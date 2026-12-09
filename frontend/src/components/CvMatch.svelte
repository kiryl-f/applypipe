<script lang="ts">
  import { fetchCvMatch, type CvRoleMatchResponse } from '../lib/api';
  import { chunkBody, cvScoreTitle } from '../lib/cvText';

  interface Props {
    jobId: number;
  }

  let { jobId }: Props = $props();

  let response = $state<CvRoleMatchResponse | null>(null);
  let failed = $state(false);
  let open = $state<Record<number, boolean>>({});

  $effect(() => {
    const id = jobId;
    response = null;
    failed = false;
    open = {};
    let cancelled = false;
    fetchCvMatch(id)
      .then((result) => {
        if (!cancelled) response = result;
      })
      .catch(() => {
        if (!cancelled) failed = true;
      });
    return () => {
      cancelled = true;
    };
  });

  const hidden = $derived(failed || response?.state === 'off' || response?.state === 'no-cv');
  const title = $derived(cvScoreTitle(response?.model ?? ''));
</script>

{#if response && !hidden}
  <section class="cv" aria-label="Closest parts of your CV">
    <h2>Closest parts of your CV</h2>
    {#if response.match === null || response.match.chunks.length === 0}
      <p class="cv__wait">Matching…</p>
    {:else}
      <ul>
        {#each response.match.chunks as chunk (chunk.index)}
          <li>
            <button
              class="cv__item"
              type="button"
              aria-expanded={open[chunk.index] === true}
              onclick={() => (open[chunk.index] = !open[chunk.index])}
            >
              <span class="cv__score" title={title}>{chunk.score.toFixed(2)}</span>
              <span class="cv__copy">
                {#if chunk.heading}<span class="cv__heading">{chunk.heading}</span>{/if}
                <span class="cv__text" class:cv__text--open={open[chunk.index] === true}>
                  {chunkBody(chunk.heading, chunk.text)}
                </span>
              </span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}

<style>
  .cv {
    margin: 0 0 24px;
    border: 1px solid var(--line);
    border-radius: calc(var(--radius) + 2px);
    background: var(--panel);
    padding: 12px 14px;
  }

  .cv h2 {
    margin: 0 0 8px;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--ink-2);
  }

  .cv ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 10px;
  }

  .cv__item {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 10px;
    align-items: start;
    width: 100%;
    padding: 0;
    border: 0;
    background: none;
    text-align: left;
    color: inherit;
  }

  .cv__score {
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--ink-3);
    padding-top: 2px;
  }

  .cv__heading {
    display: block;
    font-size: 13px;
    font-weight: 600;
  }

  .cv__text {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    color: var(--ink-2);
    font-size: 13px;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }

  .cv__text--open {
    display: block;
    -webkit-line-clamp: unset;
    line-clamp: unset;
  }

  .cv__wait {
    margin: 0;
    color: var(--ink-3);
    font-size: 13px;
  }
</style>
