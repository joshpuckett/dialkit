<script lang="ts">
  import { mountVersionGallery, type VersionGalleryProps } from 'dialkit/vanilla';
  import { island, plain } from '../island';

  let props: VersionGalleryProps = $props();
</script>

<div class="dialkit-versions-host" style="display: contents" use:island={[mountVersionGallery, plain({ ...props })]}></div>
