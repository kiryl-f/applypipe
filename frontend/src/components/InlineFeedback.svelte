<script lang="ts">
  interface Props {
    tone: 'success' | 'error' | 'info';
    message: string | null;
    autoDismissMs?: number;
    ondismiss?: () => void;
  }

  let { tone, message, autoDismissMs = 3500, ondismiss }: Props = $props();

  let visible = $state(false);

  $effect(() => {
    if (!message) {
      visible = false;
      return;
    }
    visible = true;
    if (autoDismissMs <= 0) return;
    const timer = setTimeout(() => {
      visible = false;
      ondismiss?.();
    }, autoDismissMs);
    return () => clearTimeout(timer);
  });
</script>

{#if message && visible}
  <p
    class="inline-feedback"
    class:inline-feedback--success={tone === 'success'}
    class:inline-feedback--error={tone === 'error'}
    class:inline-feedback--info={tone === 'info'}
    role={tone === 'error' ? 'alert' : 'status'}
  >
    {message}
  </p>
{/if}

<style>
  .inline-feedback {
    margin: 8px 0 0;
    padding: 6px 0;
    font-size: 13px;
    font-weight: 500;
    line-height: 1.35;
  }

  .inline-feedback--success {
    color: var(--success);
  }

  .inline-feedback--error {
    color: var(--danger);
  }

  .inline-feedback--info {
    color: var(--ink-muted);
  }
</style>