<template>
  <main class="studioPage">
    <header class="studioBar">
      <router-link to="/home" class="backLink"><icon-arrow-left :size="17" aria-hidden="true" />返回 AICCI</router-link>
    </header>
    <iframe class="studioFrame" src="/idrama/" title="互动剧导演工坊" allow="fullscreen" />
  </main>
</template>

<style scoped>
.studioPage { display: flex; flex-direction: column; height: 100dvh; background: #0b0d12; }
.studioBar { display: flex; align-items: center; padding: 0 16px; min-height: 40px; border-bottom: 1px solid #29303c; }
.backLink { display: inline-flex; align-items: center; gap: 7px; color: #e8edf5; font-size: 13px; text-decoration: none; }
.backLink:hover { color: #e8b05c; }
.studioFrame { display: block; width: 100%; flex: 1; min-height: 0; border: 0; }
</style>
