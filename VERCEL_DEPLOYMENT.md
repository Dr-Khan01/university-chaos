# Deploy UniFlow: Vercel frontend + Render backend

This project uses a traditional Node server and a JSON-file data store. Deploy the static frontend to Vercel and the Node API to Render. Do not deploy the current backend as a Vercel static site.

## 1. Push this folder to GitHub
Create a repository and upload the complete `UniversityChaos_Vercel_Deploy` folder contents (the folder itself may be the repository root).

## 2. Deploy the backend on Render
1. Sign in at https://render.com and choose **New > Web Service**.
2. Connect the GitHub repository.
3. Set **Root Directory** to `backend`.
4. Runtime: Node.
5. Build Command: leave blank (or `npm install` is not needed).
6. Start Command: `node server.js`.
7. Create the service. Wait for it to become Live.
8. Copy its public URL, e.g. `https://your-api.onrender.com`.
9. Check `https://your-api.onrender.com/api/health`; expected JSON is `{"ok":true,"service":"University Chaos API"}`.

Important: the current backend writes `store.json` to its local filesystem. On Render's free instance, local filesystem changes are ephemeral and may be lost on restart/redeploy. This is acceptable only for a temporary competition demo. For persistent real use, replace JSON storage with a managed database (Postgres/Supabase/Neon) and use a proper authentication/session design. Render persistent disks are a paid feature and attach to supported services.

## 3. Point frontend at the deployed backend
Before deploying to Vercel, edit `frontend/config.js`:

```js
window.API_BASE_URL = 'https://your-api.onrender.com';
```

Do not add `/api` at the end. Do not add a trailing slash.

Commit and push this change to GitHub.

## 4. Deploy frontend on Vercel
1. Sign in at https://vercel.com.
2. Click **Add New > Project**.
3. Import the same GitHub repository.
4. In Configure Project, set **Root Directory** to `frontend`.
5. Framework Preset: **Other**.
6. Build Command: leave empty / override disabled.
7. Output Directory: `.` (current directory) if Vercel requires a value.
8. Install Command: leave empty.
9. Deploy.
10. Open the generated `*.vercel.app` URL.

## 5. Test production
- Open the Vercel website.
- Login as student `FA26-BAI-001` / `Student@123`.
- Login as admin `ADMIN-001` / `Admin@123`.
- Verify that dashboards load, fee challan is visible, course list loads, and admin pages work.
- Test the backend health URL independently.
- If the browser console reports a network/CORS error, verify `frontend/config.js` has the correct Render URL and redeploy.

## 6. Team GitHub routine
Keep one repository. Use branches:
- `feature/api-backend`
- `feature/student-portal`
- `feature/admin-qa`

Only the backend owner edits `backend/`; frontend owners edit `frontend/`. Push a commit from each member each hour, then merge tested branches into `main`.

## Known deployment limitations
- This is a competition prototype. The JSON file store is not durable on free cloud instances.
- The backend's in-memory session map is not reliable across multiple server instances/restarts. Use persistent sessions/JWT validation for a robust deployment.
- For a judge-facing demonstration, seed the data immediately before the demo and avoid restarting the API while presenting.
- Do not use real student records or payment information.
