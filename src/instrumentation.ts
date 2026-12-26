export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startReviewMail } = await import("./lib/review-mail");
    startReviewMail();
    const { backfillRecordingChecks } = await import("./lib/review");
    await backfillRecordingChecks().catch((e) => console.error("[review] backfill of recording checks failed", e));
  }
}
