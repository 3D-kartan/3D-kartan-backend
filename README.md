# 3D-kartan-backend

This is a simple backend server for 3D-kartan that handles address searching and 
forms management for the frontend.

The address search needs a PostgreSQL + PostGIS table to be set up, to search against it.

The forms store can be either fs (as a json-file) or pg. Pg is recommended for production.

Environment: the backend has been tested and works being deployed in an Microsoft server hosted via IIS.

---

## Set up the application

1. Clone the repo
2. CD app
3. `npm install`
4. Configure proper PostgreSQL + PostGIS setup (schema, tables and user)
5. Set the proper `.env` variables (you also have to run `hash-admin-password.js` to get your hashed password). There are many variable to configure, see more at the `.env.example` : [https://github.com/3D-kartan/3D-kartan-backend/blob/main/app/.env.example](https://github.com/3D-kartan/3D-kartan-backend/blob/main/app/.env.example ) 
6. Configure a proper `web.config` file in the frontend folder of the IIS. Example [here](web config.md)
7. If you wish to deply the service with auto start in an server environment.
Set up a task, running the `.bat` script triggering `node server.js`
8. If you wish to skip auto start, then just run `node server.js` and the service will be up an running

The backend runs on `127.0.0.1:4001` and is not reachable from the network. Visitors never connect to it directly. IIS (with ARR) receives every request and forwards it to the backend through URL rewrite rules.

---

## Admin interface for forms management

The backend comes with three html sites one for forms creating, one for viewing forms submissions and one that handles the login. The admin interface is protected by a cookie-based basic encryption.

They are locally reached from:

- `127.0.0.1:4001/admin/forms.html`
- `127.0.0.1:4001/admin/submissions.html`
- `127.0.0.1:4001/admin/login.html`

or public (via URL Rewrite)

- `https://your-URL/admin/forms.html`
- `https://your-URL/admin/submissions.html`
- `https://your-URL/admin/login.html`

---

## Recommended requirements: 

- Deployment on a Microsoft server with IIS.
- Good knowledge of DB, Microsoft server + IIS and the basics of coding.
- PostgreSQL + PostGIS (DB to store forms and sumbission and search addresses).
    - A dedicated schema for addresses and a table where they are stored and dedicated user that has read only permission on that table. That table will then be specified in th `src/routes/addresses.routes.js` file in the variable `SEARCH_SQL`. That variable points to where the selection in the database will take place. The db-columns in that variable will have to match the `key-value-pairs` within the properties object of the `createAddressSearchHandler` function in `src/routes/addresses.routes.js`.
    - Those db-columns also has to match in the frontends searchbar file `src/config/ui/searchbar.js` within the `suggestion` variable, temp point lable text and search drop down list.









