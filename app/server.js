import "dotenv/config";
import path from "node:path";
import express from "express";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import morgan from "morgan";
import cors from "cors";
import helmet from "helmet";
import config from "./src/app/config.js";
import { AppError, isAppError, NotFoundError, ValidationError } from "./src/app/errors.js";
import storage from "./src/storage/index.js";
import createPublicFormsRouter from "./src/routes/forms.public.routes.js";
import createAdminFormsRouter from "./src/routes/forms.admin.routes.js";
import cookieParser from "cookie-parser";
import { loginHandler, logoutHandler, meHandler } from "./src/app/auth.controller.js";
import { requireSession } from "./src/app/session.middleware.js";
import { requireSameOrigin } from "./src/app/sameOrigin.middleware.js";
import { createAdminAccessGuard } from "./src/app/adminAccess.middleware.js";
import { limitBodyDepth } from "./src/app/bodyDepth.middleware.js";
import { getAddressPool } from "./src/db/pool.js";
import { createAddressSearchHandler, ADDRESS_PATH, isAddressSearchPath } from "./src/routes/addresses.routes.js";
import { getClientIp } from "./src/utils/clientIp.js";
import { cspProfile } from "./src/utils/cspProfile.js";
import { createAccessLogStream, createRotatingLog } from "./src/utils/accessLog.js";

// One key per visitor for the rate limiters: the client address without any
// port (see utils/clientIp.js). IPv6 addresses are grouped per subnet.
const clientKey = (req) => ipKeyGenerator(getClientIp(req));

// The access log shows the same cleaned address.
morgan.token("remote-addr", (req) => getClientIp(req));

function createApp() {
  const app = express();

  app.disable("x-powered-by");

  if (config.nodeEnv === "production" && config.trustProxy === true) {
    console.warn(
      "[config] TRUST_PROXY=true trusts every X-Forwarded-For value, which a " +
      "visitor can fake, so rate limits can be bypassed. Set " +
      "TRUST_PROXY_HOPS to the number of proxies in front of this server " +
      "(1 for IIS with ARR)."
    );
  }

  app.set("trust proxy", config.trustProxy);
  app.set("query parser", "simple");

  // Second lock on the admin side: first in line, before anything else can
  // answer. Uses the same paths as the admin routes further down.
  if (config.adminAllowedIps) {
    if (config.trustProxy === false) {
      console.warn(
        "[config] ADMIN_ALLOWED_IPS is set but TRUST_PROXY / TRUST_PROXY_HOPS is not. " +
        "Behind IIS every request then comes from the address of IIS itself, " +
        "so the admin side will refuse everyone."
      );
    }

    app.use(
      ["/admin", "/3d-kartan/backend/auth", "/3d-kartan/backend/admin"],
      createAdminAccessGuard(config.adminAllowedIps)
    );
  }

  // Helmet sets secure HTTP response headers including Content-Security-Policy,
  // X-Content-Type-Options, X-Frame-Options, Referrer-Policy, and more.
  // HSTS is handled separately below so it can be restricted to prod+HTTPS.
  //
  // Three policies (see utils/cspProfile.js), set on every response:
  //   - Form.io builder page: 'unsafe-eval' (lodash templates use new Function)
  //     and inline styles (Form.io writes them). The only page that needs it.
  //   - Other admin pages: own scripts and own style files only.
  //   - Everything else, the JSON API included: loads nothing at all.
  // Inline scripts are blocked everywhere.
  const baseHelmetOptions = {
    hsts: false,
    hidePoweredBy: false, // already disabled via app.disable()
    referrerPolicy: { policy: "no-referrer" }
  };

  const createPageHelmet = ({ scriptSrc, styleSrc }) =>
    helmet({
      ...baseHelmetOptions,
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc,
          styleSrc,
          imgSrc:     ["'self'", "data:", "blob:"],
          connectSrc: ["'self'"],
          fontSrc:    ["'self'", "data:"],
          objectSrc:  ["'none'"],
          frameAncestors: ["'none'"],
          baseUri:    ["'self'"],
        }
      }
    });

  const cspHelmet = {
    builder: createPageHelmet({
      scriptSrc: ["'self'", "'unsafe-eval'"],
      styleSrc: ["'self'", "'unsafe-inline'"]
    }),
    page: createPageHelmet({
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"]
    }),
    api: helmet({
      ...baseHelmetOptions,
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'none'"],
          frameAncestors: ["'none'"]
        }
      }
    })
  };

  app.use((req, res, next) => cspHelmet[cspProfile(req.path)](req, res, next));

  // Login and admin API responses can hold personal data (submissions), so
  // browsers and proxies must not store them.
  app.use(
    ["/3d-kartan/backend/auth", "/3d-kartan/backend/admin"],
    (req, res, next) => {
      res.setHeader("Cache-Control", "no-store");
      next();
    }
  );

  // Permissions-Policy and conditional HSTS (production + HTTPS only).
  // HSTS is sent for this host only, without "includeSubDomains": that would
  // also apply to every other *.your-domain.se name. Whether the request came over
  // HTTPS is what Express concludes (req.secure), which with TRUST_PROXY follows
  // the X-Forwarded-Proto header of the trusted proxy only. A header sent by a
  // visitor is not believed.
  app.use((req, res, next) => {
    res.setHeader("Permissions-Policy", "geolocation=(), microphone=(), camera=()");

    if (config.nodeEnv === "production" && req.secure) {
      res.setHeader("Strict-Transport-Security", "max-age=31536000");
    }

    next();
  });
    // CORS – only allow the configured frontend origin
  if (config.corsOrigin) {
    app.use(
      cors({
        origin: config.corsOrigin,
        methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allowedHeaders: ["Content-Type"],
        credentials: false
      })
    );
  }
  
  // Request logging (the access log, with visitor IP addresses).
  //   - Production: only when STORE_LOGS=true, in a rotating file (daily,
  //     10 MB cap, gzip, LOG_MAX_FILES kept) so it can not grow without limit.
  //     If that file can not be created, it is written to the console.
  //     Without STORE_LOGS, requests are not logged at all.
  //   - Development and tests: written to the console, as before.
  if (config.nodeEnv !== "production") {
    app.use(morgan("dev"));
  } else if (config.storeLogs) {
    const accessLogStream = createAccessLogStream(config);

    app.use(
      accessLogStream
        ? morgan("combined", { stream: accessLogStream })
        : morgan("combined")
    );
  }

  // Rate limiting. The limits are set in .env (see config.js). The address
  // search has its own counter, because typing one address sends several
  // requests and must not use up the quota for forms. Only the requests that
  // the search route really answers are left out of the general counter (see
  // isAddressSearchPath); anything else, however close, is counted there.
  const isAddressRequest = (req) =>
    config.storageDriver === "pg" && isAddressSearchPath(req.path);

  const globalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.rateLimits.globalPer15Min,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: clientKey,
    skip: isAddressRequest
  });

  const publicSubmissionLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.rateLimits.submissionsPer15Min,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: clientKey
  });

  const addressLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: config.rateLimits.addressesPerMin,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: clientKey
  });

  // Strict brute-force protection on login
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.rateLimits.loginFailuresPer15Min,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    keyGenerator: clientKey
  });

  // The limiters run before the body is read, so a flood of large requests is
  // turned away without being parsed.
  app.use(globalLimiter);

  // Stricter limit on public form submissions
  app.use("/3d-kartan/backend/public/forms/:formId/submissions", publicSubmissionLimiter);

  // Login attempts are counted here; the login handler itself comes after the
  // body parser below.
  app.post("/3d-kartan/backend/auth/login", loginLimiter);

  app.use(
    express.json({
      limit: "256kb",
      strict: true,
      type: ["application/json", "application/*+json"]
    })
  );
  // A body nested absurdly deep is refused before anything copies or checks it.
  app.use(limitBodyDepth);

  // Cookie parser – for session cookies
  app.use(cookieParser());

  // A change to the admin side or to the login must come from this site.
  app.use(["/3d-kartan/backend/auth", "/3d-kartan/backend/admin"], requireSameOrigin);

  // Auth endpoints
  app.post("/3d-kartan/backend/auth/login", loginHandler);
  app.post("/3d-kartan/backend/auth/logout", logoutHandler);
  app.get("/3d-kartan/backend/auth/me", meHandler);

  // --- Address search against db ---
  // Only with the PostgreSQL driver: the addresses live in PostGIS.
  if (config.storageDriver === "pg") {
    app.get(
      ADDRESS_PATH,
      addressLimiter,
      createAddressSearchHandler({
        getPool: getAddressPool,
        maxConcurrent: config.addressMaxConcurrent
      })
    );
  }


  // Serve admin UI static files
  app.use(
    "/admin",
    express.static(path.join(process.cwd(), "public-admin"), {
      index: "forms.html",
      dotfiles: "deny"
    })
  );

  app.get("/healthz", async (req, res, next) => {
    try {
      await storage.initStorage();
      res.status(200).json({
        ok: true,
        time: new Date().toISOString()
      });
    } catch (error) {
      next(error);
    }
  });

  //CONSOLE LOGGING
  if (config.nodeEnv !== "production") {
    app.use((req, res, next) => {
      console.log("INCOMING", req.method, req.url);
      next();
    });
  }

  // Findings of the submission check are printed to the console and, in
  // production, also stored in a rotating file next to the access log, so they
  // can be read later (and are removed after LOG_MAX_FILES days).
  const findingsLog =
    config.nodeEnv === "production"
      ? createRotatingLog("submission-check.log", config)
      : null;

  const onSubmissionFindings = (entry) => {
    const line = JSON.stringify(entry);

    console.warn("[submission-check]", line);
    findingsLog?.write(`${new Date().toISOString()} ${line}\n`);
  };

  app.use(
    "/3d-kartan/backend/public",
    createPublicFormsRouter({
      submissionValidation: config.submissionValidation,
      maxDataBytes: config.submissionMaxDataKb * 1024,
      onFindings: onSubmissionFindings
    })
  );
  app.use("/3d-kartan/backend/admin", requireSession, createAdminFormsRouter());

  app.use((req, res, next) => {
    next(new NotFoundError("Route not found"));
  });

  app.use((error, req, res, next) => {
    if (config.nodeEnv !== "production") {
      console.error("ERROR handler:", {
        name: error.name,
        code: error.code,
        message: error.message,
        stack: error.stack
      });
    }
    if (res.headersSent) {
      return next(error);
    }

    if (
      error instanceof SyntaxError &&
      error.status === 400 &&
      Object.prototype.hasOwnProperty.call(error, "body")
    ) {
      error = new ValidationError("Malformed JSON body");
    }

    // The body parser reports a too large or unreadable body as a client error
    // (for example 413). Pass that on, instead of answering 500 as for a fault
    // in the server.
    if (
      !isAppError(error) &&
      Number.isInteger(error?.status) &&
      error.status >= 400 &&
      error.status < 500 &&
      error.expose === true
    ) {
      const tooLarge = error.status === 413;

      error = new AppError(tooLarge ? "Request body too large" : "Invalid request body", {
        statusCode: error.status,
        code: tooLarge ? "PAYLOAD_TOO_LARGE" : "BAD_REQUEST",
        expose: true
      });
    }

    // A web address with broken percent-encoding (for example "%E0%A4%A") is
    // the visitor's mistake, not a fault in the server.
    if (error instanceof URIError) {
      error = new AppError("Invalid URL", {
        statusCode: 400,
        code: "BAD_REQUEST",
        expose: true
      });
    }

    const appError = isAppError(error)
      ? error
      : new AppError("Internal server error", {
          statusCode: 500,
          code: "INTERNAL_SERVER_ERROR",
          expose: false
        });

    if (appError.statusCode >= 500) {
      console.error("[request-error]", {
        method: req.method,
        // Without the query string: it can hold what a visitor searched for.
        path: req.originalUrl.split("?")[0],
        code: appError.code,
        message: error?.message ?? appError.message
      });
    }

    const body = {
      error: {
        code: appError.code,
        message: appError.expose ? appError.message : "Internal server error"
      }
    };

    if (appError.expose && appError.details !== null && appError.details !== undefined) {
      body.error.details = appError.details;
    }

    res.status(appError.statusCode).json(body);
  });

  return app;
}

async function startServer() {
  await storage.initStorage();

  const app = createApp();

  const onListening = () => {
    console.log(
      `[server] listening on ${config.host ?? "all addresses"}:${config.port} (${config.nodeEnv}, storage=${config.storageDriver})`
    );
  };

  const server = config.host
    ? app.listen(config.port, config.host, onListening)
    : app.listen(config.port, onListening);

  let shuttingDown = false;

  async function shutdown(signal) {
    if (shuttingDown) {
      return;
    }

    shuttingDown = true;
    console.log(`[server] received ${signal}, shutting down`);

    const forceCloseTimer = setTimeout(() => {
      console.error("[server] forced shutdown after timeout");
      process.exit(1);
    }, 10000);

    forceCloseTimer.unref?.();

    try {
      await new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      });

      await storage.closeStorage();

      clearTimeout(forceCloseTimer);
      console.log("[server] shutdown complete");
      process.exit(0);
    } catch (error) {
      clearTimeout(forceCloseTimer);
      console.error("[server] shutdown error", error);
      process.exit(1);
    }
  }

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });

  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });

  process.on("unhandledRejection", (reason) => {
    console.error("[process] unhandledRejection", reason);
  });

  process.on("uncaughtException", (error) => {
    console.error("[process] uncaughtException", error);
    void shutdown("uncaughtException");
  });
}

startServer().catch((error) => {
  console.error("[startup-error]", error);
  process.exit(1);
});