export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startReviewMail } = await import("./lib/review-mail");
    startReviewMail();
  }
}
