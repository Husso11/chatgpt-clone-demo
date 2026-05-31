import "dotenv/config";
import express from "express";
import db from "./db/db.config.js";
import mainRouter from "./src/api/main.route.js";
import { errorHandler } from "./src/middleware/error-handler.js";
import cors from "cors";
const app = express();
// Enable CORS for all requests
app.use(cors());
app.use(express.json());
app.use("/api", mainRouter);
// final middleware for handling errors
app.use((err, req, res, next) => {
  console.error(err.stack); // This will show in your server terminal
  res.status(500).send("Something broke!");
});
app.use(errorHandler);

async function startServer() {
  try {
    const connection = await db.getConnection();
    connection.release();
    console.log("Database connection established successfully.");
    app.listen(3000, (err) => {
      if (err) throw err;

      console.log("Server is running on port http://localhost:3000");
    });
  } catch (error) {
    console.error("Error starting the server:", error.message);
  }
}
startServer();
