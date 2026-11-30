<script lang="ts">
  import { ROUTES } from '../lib/routes';

  interface Readiness {
    hasResume: boolean;
    hasTitles: boolean;
    hasBoards: boolean;
    readyForSearch: boolean;
    doneCount: number;
  }

  interface Props {
    readiness: Readiness;
  }

  let { readiness }: Props = $props();

  const complete = $derived(readiness.doneCount === 3);

  const steps = $derived([
    {
      title: 'Resume',
      done: readiness.hasResume,
      detail: 'Turns on fit checks and cover letters.',
    },
    {
      title: 'Job titles',
      done: readiness.hasTitles,
      detail: 'Roles are saved only if the title matches.',
    },
    {
      title: 'Company boards',
      done: readiness.hasBoards,
      detail: 'Greenhouse, Lever, or Ashby boards to search.',
    },
  ]);
</script>

{#if complete}
  <p class="steps__ready">
    Resume, job titles, and company boards are set.
    <a class="btn btn--ghost steps__link" href={ROUTES.jobs} data-router-link>Go to Jobs</a>
  </p>
{:else}
  <ol class="steps" aria-label="Profile setup">
    {#each steps as step, index (step.title)}
      <li class="step" class:step--done={step.done}>
        <span class="step__check" aria-hidden="true">{step.done ? '✓' : index + 1}</span>
        <div class="step__body">
          <p class="step__title">Step {index + 1} — {step.title}</p>
          <p class="step__detail">{step.detail}</p>
        </div>
      </li>
    {/each}
  </ol>
  <p class="steps__progress">{readiness.doneCount} of 3 steps complete</p>
{/if}

<style>
  .steps {
    list-style: none;
    margin: 0 0 20px;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--step-gap);
  }

  .step {
    display: flex;
    gap: 12px;
    padding: 12px 14px;
    border: 1px solid var(--separator);
    border-radius: var(--radius-lg);
    background: var(--surface-raised);
  }

  .step--done {
    border-color: var(--accent-soft);
    background: var(--accent-soft);
  }

  .step__check {
    flex: none;
    width: 28px;
    height: 28px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    font-size: 13px;
    font-weight: 700;
    color: var(--ink-muted);
    background: var(--surface);
    border: 1px solid var(--separator);
  }

  .step--done .step__check {
    color: var(--accent);
    border-color: var(--accent-line);
  }

  .step__body {
    min-width: 0;
  }

  .step__title {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    color: var(--ink);
  }

  .step__detail {
    margin: 4px 0 0;
    font-size: 13px;
    line-height: 1.4;
    color: var(--ink-muted);
  }

  .steps__progress,
  .steps__ready {
    margin: 0 0 24px;
    font-size: 14px;
    color: var(--ink-muted);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .steps__ready {
    margin-bottom: 16px;
  }

  .steps__link {
    padding: 6px 12px;
    font-size: 13px;
  }
</style>
