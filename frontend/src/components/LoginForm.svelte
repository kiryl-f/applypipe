<script lang="ts">
  import { login, setupAccount, type User } from '../lib/api';

  interface Props {
    needsSetup: boolean;
    signedin: (user: User) => void;
  }

  let { needsSetup, signedin }: Props = $props();

  let username = $state('');
  let password = $state('');
  let submitting = $state(false);
  let error = $state<string | null>(null);
  let dismissedSetup = $state(false);

  const setupMode = $derived(needsSetup && !dismissedSetup);

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (submitting) return;

    const name = username.trim();
    if (!name || !password) {
      error = 'Enter your username and password.';
      return;
    }
    if (setupMode && password.length < 8) {
      error = 'Use at least 8 characters for the password.';
      return;
    }

    submitting = true;
    error = null;
    try {
      const user = setupMode ? await setupAccount(name, password) : await login(name, password);
      signedin(user);
    } catch (err) {
      const message = err instanceof Error ? err.message : setupMode ? 'Failed to create account' : 'Login failed';
      if (setupMode && /already exists/i.test(message)) {
        dismissedSetup = true;
      }
      error = message;
    } finally {
      submitting = false;
    }
  }
</script>

<div class="login">
  <form class="login__form" onsubmit={handleSubmit}>
    <h1 class="login__title page-title">ApplyPipe</h1>
    <p class="login__lead">
      {setupMode ? 'Create the account for this ApplyPipe. Sign-up closes after this.' : 'Sign in to your job pipeline.'}
    </p>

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
        autocomplete={setupMode ? 'new-password' : 'current-password'}
        bind:value={password}
        disabled={submitting}
      />
    </div>

    {#if error}
      <p class="form-error" role="alert">{error}</p>
    {/if}

    <button class="btn btn--primary btn--hero login__submit" type="submit" disabled={submitting}>
      {submitting ? (setupMode ? 'Creating…' : 'Signing in…') : setupMode ? 'Create account' : 'Sign in'}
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

  .login__form {
    width: 100%;
    max-width: 320px;
  }

  .login__title {
    margin: 0 0 8px;
  }

  .login__lead {
    margin: 0 0 20px;
    font-size: 15px;
    color: var(--ink-muted);
    line-height: 1.45;
  }

  .login__submit {
    margin-top: 4px;
  }
</style>
