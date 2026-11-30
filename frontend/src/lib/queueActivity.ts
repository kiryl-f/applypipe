import type { Job, QueueSummary } from './api';

export function formatQueueActivity(summary: QueueSummary | null, jobs: Job[]): string | null {
  if (!summary) return null;
  const tasks = summary.tasks ?? [];
  const writingTasks = tasks.filter((task) => task.type === 'cover_letter' && task.status === 'PROCESSING');
  const searching = tasks.some((task) => task.type === 'search' && task.status === 'PROCESSING');
  const fitCount = tasks.filter((task) => task.type === 'fit_check').length;
  const parts: string[] = [];
  if (searching) parts.push('Searching boards…');
  if (fitCount > 0) {
    parts.push(`Checking fit for ${fitCount} ${fitCount === 1 ? 'role' : 'roles'}…`);
  }
  if (writingTasks.length === 1) {
    const task = writingTasks[0];
    const job = task.jobId !== null ? jobs.find((item) => item.id === task.jobId) : null;
    parts.push(job ? `Writing cover letter for ${job.title}` : 'Writing cover letter…');
  } else if (writingTasks.length > 1) {
    parts.push(`Writing ${writingTasks.length} cover letters…`);
  }
  if (parts.length === 0 && summary.failed > 0) {
    parts.push(summary.failed === 1 ? '1 task failed' : `${summary.failed} tasks failed`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}