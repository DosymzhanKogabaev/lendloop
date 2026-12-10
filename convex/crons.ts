import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Re-sends notifications whose delivery attempt never reported back.
crons.interval("retry stuck notifications", { minutes: 10 }, internal.automation.retryStuck, {});

export default crons;
