<script lang="ts">
  import { overlay } from '../lib/overlay';
  import { ROUTES } from '../lib/routes';

  interface Props {
    username: string;
    signingOut: boolean;
    signOutError: string | null;
    onsignout: () => void;
  }

  let { username, signingOut, signOutError, onsignout }: Props = $props();

  let open = $state(false);
  let trigger = $state<HTMLButtonElement | null>(null);

  const initial = $derived((username.trim().charAt(0) || 'A').toUpperCase());

  function close(): void {
    open = false;
  }

  function toggle(): void {
    open = !open;
  }
</script>

<div class="menu">
  <button
    bind:this={trigger}
    class="avatar"
    type="button"
    aria-label="Profile and sign out"
    aria-haspopup="menu"
    aria-expanded={open}
    onclick={toggle}
  >
    {initial}
  </button>
  {#if open}
    <div
      class="menu__pop"
      role="menu"
      aria-label="Account"
      use:overlay={{ onclose: close, ignore: trigger }}
    >
      <p class="menu__user">{username}</p>
      <a class="menu__item" role="menuitem" href={ROUTES.profile} data-router-link onclick={close}>Profile</a>
      <button class="menu__item" role="menuitem" type="button" onclick={onsignout} disabled={signingOut}>
        {signingOut ? 'Signing out…' : 'Sign out'}
      </button>
      {#if signOutError}
        <p class="form-error menu__error" role="alert">{signOutError}</p>
      {/if}
    </div>
  {/if}
</div>

<style>
  .menu {
    position: relative;
  }

  .avatar {
    width: 30px;
    height: 30px;
    border-radius: 50%;
    border: 1px solid var(--line-strong);
    background: var(--panel-2);
    font-weight: 600;
    font-size: 12px;
    color: var(--ink);
  }

  .menu__pop {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 30;
    min-width: 180px;
    padding: 6px;
    background: var(--panel);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  }

  .menu__user {
    margin: 0;
    padding: 6px 8px 8px;
    color: var(--ink-2);
    font-size: 13px;
  }

  .menu__item {
    display: block;
    width: 100%;
    text-align: left;
    text-decoration: none;
    border: 0;
    background: none;
    color: var(--ink);
    border-radius: var(--radius);
    padding: 8px;
    font-weight: 600;
    font-size: 13px;
  }

  .menu__item:hover {
    background: var(--panel-2);
  }

  .menu__error {
    margin: 6px 8px;
  }
</style>
