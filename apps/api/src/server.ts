import "./config/environment.js";
import { app } from "./app.js";

const port = Number(process.env.PORT ?? 3000);

console.log(
  `Razorpay environment loaded: RAZORPAY_KEY_ID=${process.env.RAZORPAY_KEY_ID?.trim() ? "yes" : "no"}, ` +
  `RAZORPAY_KEY_SECRET=${process.env.RAZORPAY_KEY_SECRET?.trim() ? "yes" : "no"}`,
);

app.listen(port, "127.0.0.1", () => {
  console.log(`API listening on http://127.0.0.1:${port}`);
});
