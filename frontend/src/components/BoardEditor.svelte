<script lang="ts">
  import type { BoardInput } from '../lib/api';

  interface Props {
    boards: BoardInput[];
    disabled?: boolean;
    onchange: (boards: BoardInput[]) => void;
  }

  let { boards, disabled = false, onchange }: Props = $props();

  function addBoard(): void {
    onchange([...boards, { source: 'greenhouse', companyName: '', boardToken: '' }]);
  }

  function removeBoard(index: number): void {
    onchange(boards.filter((_, itemIndex) => itemIndex !== index));
  }

  function updateBoard(index: number, patch: Partial<BoardInput>): void {
    onchange(
      boards.map((board, itemIndex) => (itemIndex === index ? { ...board, ...patch } : board))
    );
  }
</script>

<div class="boards">
  <div class="boards__head">
    <span class="field__label">Company boards</span>
    <button class="text-button" type="button" onclick={addBoard} {disabled}>Add company</button>
  </div>
  <p class="boards__help">
    Use the slug from the careers URL. Greenhouse <code>boards.greenhouse.io/cloudflare</code>,
    Lever <code>jobs.lever.co/spotify</code>, Ashby <code>jobs.ashbyhq.com/notion</code>.
  </p>
  {#each boards as board, index (index)}
    <div class="board">
      <select
        class="field__input"
        value={board.source}
        onchange={(event) => {
          const value = (event.currentTarget as HTMLSelectElement).value;
          updateBoard(index, {
            source: value === 'lever' || value === 'ashby' ? value : 'greenhouse',
          });
        }}
        {disabled}
        aria-label="Board type"
      >
        <option value="greenhouse">Greenhouse</option>
        <option value="lever">Lever</option>
        <option value="ashby">Ashby</option>
      </select>
      <input
        class="field__input"
        type="text"
        value={board.companyName}
        oninput={(event) => updateBoard(index, { companyName: (event.currentTarget as HTMLInputElement).value })}
        placeholder="Company"
        {disabled}
        aria-label="Company name"
      />
      <input
        class="field__input"
        type="text"
        value={board.boardToken}
        oninput={(event) => updateBoard(index, { boardToken: (event.currentTarget as HTMLInputElement).value })}
        placeholder="Board token"
        {disabled}
        aria-label="Board token"
      />
      <button class="text-button" type="button" onclick={() => removeBoard(index)} {disabled}>Remove</button>
    </div>
  {/each}
</div>

<style>
  .boards__head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    margin-bottom: 6px;
  }

  .boards__help {
    margin: 0 0 12px;
    color: var(--ink-faint);
    font-size: 13px;
    line-height: 1.5;
  }

  .boards__help code {
    font-family: var(--font-mono);
    font-size: 12px;
  }

  .board {
    display: grid;
    grid-template-columns: 130px 1fr 1fr auto;
    gap: 8px;
    align-items: center;
    margin-bottom: 12px;
  }

  @media (max-width: 800px) {
    .board {
      grid-template-columns: 1fr;
    }
  }
</style>