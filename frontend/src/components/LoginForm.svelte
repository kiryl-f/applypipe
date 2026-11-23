<script lang="ts">
  import { login, type User } from '../lib/api';

  interface Props {
    signedin: (user: User) => void;
  }

  let { signedin }: Props = $props();

  let username = $state('');
  let password = $state('');
  let submitting = $state(false);
  let error = $state<string | null>(null);

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (submitting) return;

    const name = username.trim();
    if (!name || !password) {
      error = 'Enter your username and password.';
      return;
    }

    submitting = true;
    error = null;
    try {
      const user = await login(name, password);
      signedin(user);
    } catch (err) {
      error = err instanceof Error ? err.message : 'Login failed';
    } finally {
      submitting = false;
    }
  }
</script>

<div class="login">
  <form class="login__card" onsubmit={handleSubmit}>
    <h1 class="login__title">ApplyPipe</h1>
    <p class="login__subtitle">Sign in to your job application workspace.</p>

    <div class="field">
      <label class="field__label" for="username">Username</label>
      <input
        id="username"
        class="field__input"
        type="text"
        autocomplete="username"
        bind:value={username}
        disabled={submitting}
      />
    </div>

    <div class="field">
      <label class="field__label" for="password">Password</label>
      <input
        id="password"
        class="field__input"
        type="password"
        autocomplete="current-password"
        bind:value={password}
        disabled={submitting}
      />
    </div>

    {#if error}
      <p class="login__error" role="alert">{error}</p>
    {/if}

    <button class="btn btn--primary login__submit" type="submit" disabled={submitting}>
      {submitting ? 'Signing in…' : 'Sign in'}
    </button>
  </form>
</div>

<style>
  .login {
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
  }

  .login__card {
    width: 100%;
    max-width: 360px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 28px;
  }

  .login__title {
    margin: 0 0 4px;
    font-size: 18px;
    font-weight: 600;
  }

  .login__subtitle {
    margin: 0 0 20px;
    color: var(--ink-muted);
    font-size: 13px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 14px;
  }

  .field__label {
    font-size: 13px;
    font-weight: 500;
    color: var(--ink);
  }

  .field__input {
    font: inherit;
    font-size: 14px;
    padding: 8px 10px;
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    background: var(--surface);
    color: var(--ink);
  }

  .field__input:focus {
    outline: none;
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }

  .login__error {
    margin: 0 0 14px;
    padding: 8px 10px;
    background: var(--danger-soft);
    border: 1px solid var(--danger-border);
    color: var(--danger);
    border-radius: 6px;
    font-size: 13px;
  }

  .login__submit {
    width: 100%;
  }
</style>