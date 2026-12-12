import path from "node:path";

const appDir = path.resolve(import.meta.dirname, "..");

// Bun loads .env from the working directory on its own, before any import runs,
// so upstream's dotenv `config()` call is not needed here.

// In development Dokploy keeps its files under <cwd>/.docker.
if (process.env.NODE_ENV !== "production") {
	process.chdir(appDir);
}
