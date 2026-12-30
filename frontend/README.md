# Smart Attendance frontend

The React client uses the development proxy to send `/api` requests to `http://127.0.0.1:5000`. The proxy preserves the browser's origin for local access checks.

Follow the [project setup](../README.md) first, including the copy of `.env.example` to `.env.development`. Run these commands from `frontend/`.

| Command | Purpose |
| --- | --- |
| `npm start` | Start the development server at [localhost:3000](http://localhost:3000) |
| `npm test -- --watchAll=false --runInBand` | Run the frontend tests once |
| `npm run build` | Generate the production bundle in `build/` |
