import { app } from "./app";
import { env } from "./config/env";
import { pool } from "./db/pool";

const port = env.PORT;

pool.query("SELECT 1")
  .then(() => {
    app.listen(port, () => console.log(`Backend en puerto ${port}`));
  })
  .catch((err) => {
    console.error("No se pudo conectar a PostgreSQL:", err.message);
    process.exit(1);
  });
