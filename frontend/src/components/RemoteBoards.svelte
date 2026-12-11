<script lang="ts">
  import type { RemoteBoards } from '../lib/api';

  interface Props {
    boards: RemoteBoards;
    disabled?: boolean;
    onchange: (boards: RemoteBoards) => void;
  }

  let { boards, disabled = false, onchange }: Props = $props();

  const options: { id: keyof RemoteBoards; label: string }[] = [
    { id: 'remotive', label: 'Remotive' },
    { id: 'remoteok', label: 'RemoteOK' },
    { id: 'himalayas', label: 'Himalayas' },
  ];

  function toggle(id: keyof RemoteBoards, checked: boolean): void {
    onchange({ ...boards, [id]: checked });
  }
</script>

<div class="remote">
  <p class="remote__help">Remote roles from public job boards. Each board is checked at most every 12 hours.</p>
  <div class="remote__list">
    {#each options as option (option.id)}
      <label class="remote__check">
        <input
          type="checkbox"
          checked={boards[option.id]}
          onchange={(event) => toggle(option.id, (event.currentTarget as HTMLInputElement).checked)}
          {disabled}
        />
        <span>{option.label}</span>
      </label>
    {/each}
  </div>
</div>

<style>
  .remote__help {
    margin: 0 0 12px;
    color: var(--ink-3);
    font-size: 13px;
    line-height: 1.5;
  }

  .remote__list {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-bottom: 16px;
  }

  .remote__check {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    line-height: 1.3;
  }

  .remote__check input {
    width: 16px;
    height: 16px;
    margin: 0;
    flex: none;
  }
</style>
