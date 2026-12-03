export function isTaskSchedulerEnabled() {
  return process.env.TASK_SCHEDULER_ENABLED === '1' && !!process.env.CRON_SECRET;
}
