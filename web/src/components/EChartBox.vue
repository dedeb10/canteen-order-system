<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as echarts from 'echarts'
import type { ECharts, EChartsOption } from 'echarts'

const props = withDefaults(
  defineProps<{
    option: EChartsOption
    height?: string
  }>(),
  {
    height: '290px',
  },
)

const containerRef = ref<HTMLDivElement | null>(null)
let chartInstance: ECharts | null = null
let resizeObserver: ResizeObserver | null = null

function initChart() {
  if (!containerRef.value) return
  // Vitest/JSDOM 环境下无真实渲染尺寸，跳过初始化避免 canvas 报错
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return
  try {
    chartInstance = echarts.init(containerRef.value)
    chartInstance.setOption(props.option, true)
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        chartInstance?.resize()
      })
      resizeObserver.observe(containerRef.value)
    }
  } catch {
    chartInstance = null
  }
}

watch(
  () => props.option,
  (nextOption) => {
    if (chartInstance && nextOption) {
      chartInstance.setOption(nextOption, true)
    }
  },
  { deep: true },
)

onMounted(initChart)

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
  chartInstance?.dispose()
  chartInstance = null
})
</script>

<template>
  <div ref="containerRef" class="echart-box" :style="{ height }" />
</template>

<style scoped>
.echart-box {
  width: 100%;
  min-height: 200px;
}
</style>
