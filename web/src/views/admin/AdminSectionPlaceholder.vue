<script setup lang="ts">
import { useRoute } from 'vue-router'

const route = useRoute()
</script>

<template>
  <section class="placeholder-card">
    <h2>{{ route.meta.title }}</h2>
    <p>M0 路由骨架已就绪，对应契约接口：<code>{{ route.meta.endpoint }}</code></p>
  </section>
</template>

<style scoped>
.placeholder-card {
  background: #ffffff;
  border: 1px solid #e4e7ed;
  border-radius: 8px;
  padding: 20px;
}
</style>
