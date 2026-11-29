<script lang="ts">
  interface Props {
    label?: string;
    variant?: 'inline' | 'page';
  }

  let { label = 'Loading…', variant = 'inline' }: Props = $props();
</script>

{#if variant === 'page'}
  <div class="load load--page" role="status">
    <span class="load__spinner" aria-hidden="true"></span>
    <span class="load__label">{label}</span>
  </div>
{:else}
  <div class="load load--inline" role="status">
    <span class="load__spinner" aria-hidden="true"></span>
    <span class="load__label">{label}</span>
  </div>
{/if}

<style>
  .load--inline,
  .load--page {
    display: flex;
    align-items: center;
    gap: 10px;
    color: var(--ink-muted);
    font-size: 14px;
  }

  .load--page {
    justify-content: center;
    padding: 48px 24px;
    min-height: 200px;
  }

  .load__spinner {
    width: 16px;
    height: 16px;
    flex: none;
    border-radius: 50%;
    border: 2px solid var(--border-strong);
    border-top-color: var(--accent);
    animation: load-spin 0.55s linear infinite;
  }

  .load__label {
    font-weight: 500;
  }

  @keyframes load-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .load__spinner {
      animation-duration: 1.2s;
    }
  }
</style>