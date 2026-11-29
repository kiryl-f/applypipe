<script lang="ts">
  import type { Job } from '../lib/api';
  import { jobDetailPath } from '../lib/routes';
  import { navigate } from '../lib/router';
  import PasteJobForm from '../components/PasteJobForm.svelte';

  function handleCreated(job: Job): void {
    navigate(jobDetailPath(job.id));
  }

  function handleCancel(): void {
    navigate('/jobs');
  }
</script>

<div class="add-view page-scroll">
  <PasteJobForm oncreated={handleCreated} oncancel={handleCancel} />
</div>

<style>
  .add-view {
    background: var(--surface);
    min-height: 100%;
  }
</style>