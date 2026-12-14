<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { adminApi, isM1MockEnabled } from '@/api/client'
import { ApiError } from '@/api/http'
import { loadAuthorizedStalls } from '@/composables/useAuthorizedStalls'
import { useSessionStore } from '@/stores/session'
import type { Dish, MenuItem, Shift, Slot, Stall, Station, Variant } from '@/types/api'
import {
  buildShanghaiMinuteIso,
  formatTimeHM,
  getDefaultServiceDate,
  getErrorReasonLabel,
  isWholeMinuteShanghai,
} from '@/utils/format'

const router = useRouter()
const session = useSessionStore()

const stalls = ref<Stall[]>([])
const selectedStallId = ref('')
const serviceDate = ref(getDefaultServiceDate(isM1MockEnabled))
const activeTab = ref<'slots' | 'stations'>('slots')

const slots = ref<Slot[]>([])
const stations = ref<Station[]>([])
const shifts = ref<Shift[]>([])
const dishes = ref<Dish[]>([])
const menuItems = ref<MenuItem[]>([])

const loading = ref(false)
const pageFeedback = ref<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null)

// 取餐时段弹窗（编辑态冻结原 ID、档口、供餐日与 version）
const slotDialog = ref(false)
const editingSlotSnapshot = ref<{
  id: string
  stallId: string
  serviceDate: string
  occupied: number
  version: number
} | null>(null)
const slotForm = reactive({ startHM: '13:00', endHM: '13:15', quota: 40, enabled: true })
const slotSaving = ref(false)
const slotEditStale = ref(false)
const slotFormError = ref('')

// 工位新增/编辑弹窗
const stationDialog = ref(false)
const editingStationId = ref<string | null>(null)
const stationForm = reactive({ name: '', enabled: true })
const stationSaving = ref(false)
const stationFormError = ref('')

// 工位班次新增/编辑弹窗（编辑态冻结原 ID、档口、工位、日期与 version，PUT 不提交 stationId/serviceDate）
const shiftDialog = ref(false)
const editingShiftSnapshot = ref<{
  id: string
  stallId: string
  stationId: string
  serviceDate: string
  version: number
} | null>(null)
const shiftForm = reactive({ stationId: '', startHM: '10:30', endHM: '13:30' })
const shiftSaving = ref(false)
const shiftEditStale = ref(false)
const shiftFormError = ref('')

let loadReqSeq = 0
let loadAbort: AbortController | null = null

const stationMap = computed(() => {
  const m = new Map<string, Station>()
  stations.value.forEach((s) => m.set(s.id, s))
  return m
})

const enabledStations = computed(() => stations.value.filter((s) => s.enabled))

const variantsByStation = computed(() => {
  const map = new Map<string, Array<{ dishName: string; variant: Variant }>>()
  for (const dish of dishes.value) {
    for (const v of dish.variants) {
      const list = map.get(v.stationId) ?? []
      list.push({ dishName: dish.name, variant: v })
      map.set(v.stationId, list)
    }
  }
  return map
})

const capacityOverview = computed(() => {
  const menuRemaining = menuItems.value.reduce((sum, m) => sum + (m.onSale ? m.availableQty : 0), 0)
  const menuQuota = menuItems.value.reduce((sum, m) => sum + (m.onSale ? m.quota : 0), 0)
  const slotRemaining = slots.value.reduce((sum, s) => sum + (s.enabled ? s.remaining : 0), 0)
  const slotQuota = slots.value.reduce((sum, s) => sum + (s.enabled ? s.quota : 0), 0)
  return {
    menuRemaining,
    menuQuota,
    slotRemaining,
    slotQuota,
    enabledStationCount: enabledStations.value.length,
    shiftCount: shifts.value.length,
  }
})

/** 即时提示：判断时段起止是否满足同日整分钟、开始早于结束及不与同日其他时段重叠（最终由后端判定） */
const slotValidationHint = computed(() => {
  const date = editingSlotSnapshot.value?.serviceDate ?? serviceDate.value
  const startIso = buildShanghaiMinuteIso(date, slotForm.startHM)
  const endIso = buildShanghaiMinuteIso(date, slotForm.endHM)
  if (!isWholeMinuteShanghai(startIso) || !isWholeMinuteShanghai(endIso)) {
    return '起止时刻须为整分钟格式 HH:mm（例如 12:00）'
  }
  if (startIso >= endIso) {
    return '开始时刻必须早于结束时刻（同日左闭右开区间）'
  }
  const excludeId = editingSlotSnapshot.value?.id
  const conflict = slots.value.find(
    (s) =>
      s.serviceDate === date &&
      s.id !== excludeId &&
      s.startAt < endIso &&
      startIso < s.endAt,
  )
  if (conflict) {
    return `与现有时段 #${conflict.id}（${formatTimeHM(conflict.startAt)}-${formatTimeHM(conflict.endAt)}${conflict.enabled ? '' : '，已停用'}）存在时间重叠`
  }
  return ''
})

/** 即时提示：判断班次起止是否满足同日整分钟且不与同工位其他班次重叠（最终由后端判定） */
const shiftValidationHint = computed(() => {
  const date = editingShiftSnapshot.value?.serviceDate ?? serviceDate.value
  const stationId = editingShiftSnapshot.value?.stationId ?? shiftForm.stationId
  if (!stationId) return '请先选择启用中的制作工位'
  const startIso = buildShanghaiMinuteIso(date, shiftForm.startHM)
  const endIso = buildShanghaiMinuteIso(date, shiftForm.endHM)
  if (!isWholeMinuteShanghai(startIso) || !isWholeMinuteShanghai(endIso)) {
    return '起止时刻须为整分钟格式 HH:mm（例如 10:30）'
  }
  if (startIso >= endIso) {
    return '开始时刻必须早于结束时刻（同日左闭右开区间）'
  }
  const excludeId = editingShiftSnapshot.value?.id
  const conflict = shifts.value.find(
    (sh) =>
      sh.stationId === stationId &&
      sh.serviceDate === date &&
      sh.id !== excludeId &&
      sh.startAt < endIso &&
      startIso < sh.endAt,
  )
  if (conflict) {
    return `与同工位已有班次 #${conflict.id}（${formatTimeHM(conflict.startAt)}-${formatTimeHM(conflict.endAt)}）重叠`
  }
  return ''
})

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && (err.name === 'CanceledError' || err.message === 'canceled'))
  )
}

function formatErr(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    return `${getErrorReasonLabel(err.reason)}：${err.message || fallback}`
  }
  return err instanceof Error ? err.message : fallback
}

function closeAllEditDialogs() {
  slotDialog.value = false
  editingSlotSnapshot.value = null
  slotEditStale.value = false
  slotFormError.value = ''
  stationDialog.value = false
  editingStationId.value = null
  stationFormError.value = ''
  shiftDialog.value = false
  editingShiftSnapshot.value = null
  shiftEditStale.value = false
  shiftFormError.value = ''
}

async function loadPrepData(throwOnError = false) {
  if (!selectedStallId.value) {
    slots.value = []
    stations.value = []
    shifts.value = []
    dishes.value = []
    menuItems.value = []
    return
  }

  const seq = ++loadReqSeq
  loadAbort?.abort()
  loadAbort = new AbortController()
  loading.value = true

  try {
    // 严格只调用 M1/M2 已交付的真实管理接口，绝不请求 M4 kitchenApi.getBoard
    const [slotList, stationList, shiftList, dishList, menuList] = await Promise.all([
      adminApi.listSlots(selectedStallId.value, serviceDate.value, loadAbort.signal),
      adminApi.listStations(selectedStallId.value),
      adminApi.listShifts(selectedStallId.value, serviceDate.value, loadAbort.signal),
      adminApi.listDishes(selectedStallId.value),
      adminApi.listMenuItems(selectedStallId.value, serviceDate.value),
    ])
    if (seq !== loadReqSeq) return
    slots.value = slotList
    stations.value = stationList
    shifts.value = shiftList
    dishes.value = dishList
    menuItems.value = menuList
  } catch (err) {
    if (seq !== loadReqSeq || isAbortError(err)) return
    pageFeedback.value = { type: 'error', text: formatErr(err, '加载档口排班与容量数据失败') }
    if (throwOnError) throw err
  } finally {
    if (seq === loadReqSeq) {
      loading.value = false
    }
  }
}

function openCreateSlot() {
  editingSlotSnapshot.value = null
  slotEditStale.value = false
  slotFormError.value = ''
  slotForm.startHM = '13:00'
  slotForm.endHM = '13:15'
  slotForm.quota = 40
  slotForm.enabled = true
  slotDialog.value = true
}

function openEditSlot(slot: Slot) {
  editingSlotSnapshot.value = {
    id: slot.id,
    stallId: slot.stallId,
    serviceDate: slot.serviceDate,
    occupied: slot.occupied,
    version: slot.version,
  }
  slotEditStale.value = false
  slotFormError.value = ''
  slotForm.startHM = formatTimeHM(slot.startAt)
  slotForm.endHM = formatTimeHM(slot.endAt)
  slotForm.quota = slot.quota
  slotForm.enabled = slot.enabled
  slotDialog.value = true
}

async function saveSlot() {
  if (slotSaving.value || slotEditStale.value) return
  slotFormError.value = ''
  const targetDate = editingSlotSnapshot.value?.serviceDate ?? serviceDate.value
  const targetStallId = editingSlotSnapshot.value?.stallId ?? selectedStallId.value
  const startAt = buildShanghaiMinuteIso(targetDate, slotForm.startHM)
  const endAt = buildShanghaiMinuteIso(targetDate, slotForm.endHM)
  if (!isWholeMinuteShanghai(startAt) || !isWholeMinuteShanghai(endAt) || startAt >= endAt) {
    slotFormError.value = '请填写合法的同日整分钟起止时刻（HH:mm），且开始早于结束'
    return
  }
  if (!Number.isInteger(slotForm.quota) || slotForm.quota < 1) {
    slotFormError.value = '时段最大份数必须为正整数'
    return
  }

  slotSaving.value = true
  pageFeedback.value = null
  try {
    if (editingSlotSnapshot.value) {
      // 严格对齐 SlotUpdate：不提交 serviceDate / occupied，使用冻结快照的 version
      await adminApi.updateSlot(targetStallId, editingSlotSnapshot.value.id, {
        startAt,
        endAt,
        quota: slotForm.quota,
        enabled: slotForm.enabled,
        version: editingSlotSnapshot.value.version,
      })
      pageFeedback.value = { type: 'success', text: `已保存取餐时段 #${editingSlotSnapshot.value.id} 的变更` }
    } else {
      await adminApi.createSlot(targetStallId, {
        serviceDate: targetDate,
        startAt,
        endAt,
        quota: slotForm.quota,
        enabled: slotForm.enabled,
      })
      pageFeedback.value = { type: 'success', text: `已新增 ${targetDate} 取餐时段 ${slotForm.startHM}-${slotForm.endHM}` }
    }
    slotDialog.value = false
    editingSlotSnapshot.value = null
    await loadPrepData()
  } catch (err) {
    if (
      editingSlotSnapshot.value &&
      err instanceof ApiError &&
      (err.reason === 'VERSION_CONFLICT' || err.reason === 'STATE_CHANGED')
    ) {
      // 冲突后立即使当前编辑会话失效，禁止旧表单配合新版本再次提交
      slotEditStale.value = true
      const baseText = `${formatErr(err, '时段保存冲突')}。当前编辑会话已失效，请关闭弹窗并从最新列表重新打开确认。`
      slotFormError.value = baseText
      try {
        await loadPrepData(true)
      } catch {
        slotFormError.value = `${baseText}（刷新时段列表失败，旧表单仍禁止提交）`
      }
      return
    }
    slotFormError.value = formatErr(err, '保存取餐时段失败')
  } finally {
    slotSaving.value = false
  }
}

async function toggleSlotEnabled(slot: Slot) {
  pageFeedback.value = null
  const nextEnabled = !slot.enabled
  try {
    await adminApi.updateSlot(slot.stallId, slot.id, {
      startAt: slot.startAt,
      endAt: slot.endAt,
      quota: slot.quota,
      enabled: nextEnabled,
      version: slot.version,
    })
    pageFeedback.value = {
      type: 'success',
      text: `取餐时段 ${formatTimeHM(slot.startAt)}-${formatTimeHM(slot.endAt)} 已${nextEnabled ? '开放预约' : '停用'}`,
    }
    await loadPrepData()
  } catch (err) {
    pageFeedback.value = { type: 'error', text: formatErr(err, '切换时段状态失败') }
    try {
      await loadPrepData(true)
    } catch {
      // 保留上方失败提示
    }
  }
}

function openCreateStation() {
  editingStationId.value = null
  stationFormError.value = ''
  stationForm.name = ''
  stationForm.enabled = true
  stationDialog.value = true
}

function openEditStation(station: Station) {
  editingStationId.value = station.id
  stationFormError.value = ''
  stationForm.name = station.name
  stationForm.enabled = station.enabled
  stationDialog.value = true
}

async function saveStation() {
  if (stationSaving.value) return
  const name = stationForm.name.trim()
  if (!name) {
    stationFormError.value = '请输入工位名称'
    return
  }
  stationSaving.value = true
  stationFormError.value = ''
  pageFeedback.value = null
  try {
    if (editingStationId.value) {
      await adminApi.updateStation(selectedStallId.value, editingStationId.value, {
        name,
        enabled: stationForm.enabled,
      })
      pageFeedback.value = { type: 'success', text: `已更新制作工位「${name}」` }
    } else {
      await adminApi.createStation(selectedStallId.value, {
        name,
        enabled: stationForm.enabled,
      })
      pageFeedback.value = { type: 'success', text: `已新增制作工位「${name}」` }
    }
    stationDialog.value = false
    editingStationId.value = null
    await loadPrepData()
  } catch (err) {
    stationFormError.value = formatErr(err, '保存制作工位失败')
  } finally {
    stationSaving.value = false
  }
}

async function toggleStationEnabled(station: Station) {
  pageFeedback.value = null
  try {
    await adminApi.updateStation(station.stallId, station.id, {
      name: station.name,
      enabled: !station.enabled,
    })
    pageFeedback.value = {
      type: 'success',
      text: `工位「${station.name}」已${station.enabled ? '停用（不影响历史承诺）' : '启用'}`,
    }
    await loadPrepData()
  } catch (err) {
    pageFeedback.value = { type: 'error', text: formatErr(err, '切换工位状态失败') }
  }
}

function openCreateShift() {
  editingShiftSnapshot.value = null
  shiftEditStale.value = false
  shiftFormError.value = ''
  shiftForm.stationId = enabledStations.value[0]?.id ?? ''
  shiftForm.startHM = '10:30'
  shiftForm.endHM = '13:30'
  shiftDialog.value = true
}

function openEditShift(shift: Shift) {
  editingShiftSnapshot.value = {
    id: shift.id,
    stallId: selectedStallId.value,
    stationId: shift.stationId,
    serviceDate: shift.serviceDate,
    version: shift.version,
  }
  shiftEditStale.value = false
  shiftFormError.value = ''
  shiftForm.stationId = shift.stationId
  shiftForm.startHM = formatTimeHM(shift.startAt)
  shiftForm.endHM = formatTimeHM(shift.endAt)
  shiftDialog.value = true
}

async function saveShift() {
  if (shiftSaving.value || shiftEditStale.value) return
  shiftFormError.value = ''
  const targetDate = editingShiftSnapshot.value?.serviceDate ?? serviceDate.value
  const targetStallId = editingShiftSnapshot.value?.stallId ?? selectedStallId.value
  const startAt = buildShanghaiMinuteIso(targetDate, shiftForm.startHM)
  const endAt = buildShanghaiMinuteIso(targetDate, shiftForm.endHM)
  if (!isWholeMinuteShanghai(startAt) || !isWholeMinuteShanghai(endAt) || startAt >= endAt) {
    shiftFormError.value = '请填写合法的同日整分钟起止时刻（HH:mm），且开始早于结束'
    return
  }

  shiftSaving.value = true
  pageFeedback.value = null
  try {
    if (editingShiftSnapshot.value) {
      // 严格对齐 ShiftUpdate：不提交 stationId 与 serviceDate，使用冻结快照的 version
      await adminApi.updateShift(targetStallId, editingShiftSnapshot.value.id, {
        startAt,
        endAt,
        version: editingShiftSnapshot.value.version,
      })
      pageFeedback.value = { type: 'success', text: `已保存工位班次 #${editingShiftSnapshot.value.id} 的修改` }
    } else {
      if (!shiftForm.stationId) {
        shiftFormError.value = '请选择启用中的制作工位'
        shiftSaving.value = false
        return
      }
      await adminApi.createShift(targetStallId, {
        stationId: shiftForm.stationId,
        serviceDate: targetDate,
        startAt,
        endAt,
      })
      pageFeedback.value = { type: 'success', text: `已新增 ${targetDate} 工位班次 ${shiftForm.startHM}-${shiftForm.endHM}` }
    }
    shiftDialog.value = false
    editingShiftSnapshot.value = null
    await loadPrepData()
  } catch (err) {
    if (
      editingShiftSnapshot.value &&
      err instanceof ApiError &&
      (err.reason === 'VERSION_CONFLICT' || err.reason === 'STATE_CHANGED')
    ) {
      // 冲突后立即使当前编辑会话失效，即使刷新失败也不得用新版本重提旧表单
      shiftEditStale.value = true
      const baseText = `${formatErr(err, '班次保存冲突')}。当前编辑会话已失效，请关闭弹窗并从最新列表重新打开确认。`
      shiftFormError.value = baseText
      try {
        await loadPrepData(true)
      } catch {
        shiftFormError.value = `${baseText}（刷新班次列表失败，旧表单仍禁止提交）`
      }
      return
    }
    shiftFormError.value = formatErr(err, '保存工位班次失败')
  } finally {
    shiftSaving.value = false
  }
}

function slotUsagePercent(slot: Slot): number {
  if (slot.quota <= 0) return 0
  return Math.min(100, Math.round((slot.occupied / slot.quota) * 100))
}

watch([selectedStallId, serviceDate], () => {
  // 切换档口或供餐日时关闭旧弹窗并取消陈旧请求
  closeAllEditDialogs()
  void loadPrepData()
})

onMounted(async () => {
  await session.ensureInitialized()
  const { stalls: allowed } = await loadAuthorizedStalls(session.account)
  stalls.value = allowed
  if (allowed.length > 0) {
    selectedStallId.value = allowed[0].id
  }
})

onBeforeUnmount(() => {
  loadAbort?.abort()
})
</script>

<template>
  <section class="admin-page">
    <div class="filter-bar">
      <div class="filter-left">
        <el-select
          v-model="selectedStallId"
          placeholder="选择授权档口"
          style="width: 195px"
          :disabled="stalls.length === 0"
        >
          <el-option v-for="s in stalls" :key="s.id" :label="`#${s.id} ${s.name}`" :value="s.id" />
        </el-select>
        <el-date-picker
          v-model="serviceDate"
          type="date"
          value-format="YYYY-MM-DD"
          :clearable="false"
          style="width: 150px"
        />
        <el-button :loading="loading" :disabled="!selectedStallId" @click="loadPrepData()">
          刷新数据
        </el-button>
      </div>
      <div class="filter-right">
        <el-button @click="router.push('/admin/dishes')">配置规格与工位绑定</el-button>
        <el-button
          v-if="activeTab === 'slots'"
          type="primary"
          :disabled="!selectedStallId"
          @click="openCreateSlot"
        >
          新增取餐时段
        </el-button>
        <template v-else>
          <el-button :disabled="!selectedStallId" @click="openCreateStation">新增制作工位</el-button>
          <el-button
            type="primary"
            :disabled="!selectedStallId || enabledStations.length === 0"
            @click="openCreateShift"
          >
            新增工位班次
          </el-button>
        </template>
      </div>
    </div>

    <el-alert
      v-if="pageFeedback"
      :title="pageFeedback.text"
      :type="pageFeedback.type"
      show-icon
      closable
      @close="pageFeedback = null"
    />

    <div v-if="stalls.length === 0" class="empty-card">
      当前账号暂未绑定可管理的授权档口，请联系平台管理员在「账号权限」或「档口管理」中授权。
    </div>

    <template v-else>
      <!-- 三类容量区分总览卡（菜单剩余 / 取餐时段余量 / 工位班次） -->
      <div class="kpi-strip tabular-nums">
        <div class="kpi-box">
          <span class="kpi-label">当日在售菜单剩余（按规格日配额）</span>
          <strong class="kpi-val">
            {{ capacityOverview.menuRemaining }} / {{ capacityOverview.menuQuota }} 份
          </strong>
        </div>
        <div class="kpi-box">
          <span class="kpi-label">开放取餐时段余量（按整单总份数）</span>
          <strong class="kpi-val">
            {{ capacityOverview.slotRemaining }} / {{ capacityOverview.slotQuota }} 份
          </strong>
        </div>
        <div class="kpi-box">
          <span class="kpi-label">运行中工位 / 当日排班数</span>
          <strong class="kpi-val">
            {{ capacityOverview.enabledStationCount }} 工位 · {{ capacityOverview.shiftCount }} 班次
          </strong>
        </div>
      </div>

      <div class="table-card">
        <el-tabs v-model="activeTab">
          <el-tab-pane label="取餐时段容量" name="slots">
            <div class="tab-tip">
              时段区间须为上海同日整分钟左闭右开区间（端点可相邻，停用时段仍参与重叠判定）；已被订单或批次引用后不可改起止时间。
            </div>
            <el-table v-loading="loading" :data="slots" stripe>
              <el-table-column prop="id" label="时段 ID" width="95" />
              <el-table-column label="取餐窗口" width="165">
                <template #default="{ row }">
                  <strong class="tabular-nums">
                    {{ formatTimeHM(row.startAt) }} - {{ formatTimeHM(row.endAt) }}
                  </strong>
                </template>
              </el-table-column>
              <el-table-column label="容量（occupied / quota / remaining）" min-width="240">
                <template #default="{ row }">
                  <div class="cap-cell tabular-nums">
                    <div class="cap-row">
                      <span>已预约 {{ row.occupied }} / 配额 {{ row.quota }} 份</span>
                      <strong>剩余 {{ row.remaining }} 份</strong>
                    </div>
                    <el-progress
                      :percentage="slotUsagePercent(row as Slot)"
                      :stroke-width="7"
                      :show-text="false"
                      :status="row.remaining === 0 ? 'exception' : undefined"
                    />
                  </div>
                </template>
              </el-table-column>
              <el-table-column label="开放状态" width="110">
                <template #default="{ row }">
                  <el-tag :type="row.enabled ? 'success' : 'info'" size="small">
                    {{ row.enabled ? '开放预约' : '已停用' }}
                  </el-tag>
                </template>
              </el-table-column>
              <el-table-column label="版本" width="85">
                <template #default="{ row }">
                  <el-tag size="small" effect="plain">v{{ row.version }}</el-tag>
                </template>
              </el-table-column>
              <el-table-column label="操作" width="175" align="right">
                <template #default="{ row }">
                  <el-button link type="primary" @click="openEditSlot(row as Slot)">
                    编辑时段
                  </el-button>
                  <el-button
                    link
                    :type="row.enabled ? 'warning' : 'success'"
                    @click="toggleSlotEnabled(row as Slot)"
                  >
                    {{ row.enabled ? '停用' : '启用' }}
                  </el-button>
                </template>
              </el-table-column>
            </el-table>
          </el-tab-pane>

          <el-tab-pane label="制作工位与班次" name="stations">
            <div class="station-cards">
              <div v-for="st in stations" :key="st.id" class="station-box">
                <div class="sb-head">
                  <div>
                    <strong>{{ st.name }}</strong>
                    <span class="sb-id"> #{{ st.id }}</span>
                  </div>
                  <el-tag :type="st.enabled ? 'success' : 'info'" size="small">
                    {{ st.enabled ? '运行中' : '已停用' }}
                  </el-tag>
                </div>

                <div class="sb-variants">
                  <div
                    v-for="item in variantsByStation.get(st.id) || []"
                    :key="item.variant.id"
                    class="sb-variant-chip tabular-nums"
                  >
                    {{ item.dishName }}（{{ item.variant.label }}）· 每批≤{{
                      item.variant.maxBatchQty
                    }}份 · {{ item.variant.batchMinutes }}分
                  </div>
                  <div
                    v-if="(variantsByStation.get(st.id) || []).length === 0"
                    class="sb-variant-empty"
                  >
                    暂未绑定制作规格（可在「菜品管理」绑定）
                  </div>
                </div>

                <div class="sb-actions">
                  <el-button link type="primary" size="small" @click="openEditStation(st)">
                    编辑工位
                  </el-button>
                  <el-button
                    link
                    :type="st.enabled ? 'warning' : 'success'"
                    size="small"
                    @click="toggleStationEnabled(st)"
                  >
                    {{ st.enabled ? '停用工位' : '启用工位' }}
                  </el-button>
                </div>
              </div>
            </div>

            <div class="shift-head-row">
              <h4 class="sub-heading">当日工位可排班次（{{ serviceDate }}）</h4>
              <span class="shift-sub-note">同工位班次不可重叠，改班不得截断既有有效制作计划</span>
            </div>

            <el-table v-loading="loading" :data="shifts" stripe>
              <el-table-column prop="id" label="班次 ID" width="95" />
              <el-table-column label="所属工位" min-width="180">
                <template #default="{ row }">
                  <span>{{ stationMap.get(row.stationId)?.name || `工位 #${row.stationId}` }}</span>
                  <el-tag
                    v-if="stationMap.get(row.stationId) && !stationMap.get(row.stationId)!.enabled"
                    size="small"
                    type="info"
                    style="margin-left: 6px"
                  >
                    工位已停用
                  </el-tag>
                </template>
              </el-table-column>
              <el-table-column prop="serviceDate" label="供餐日" width="120" />
              <el-table-column label="可排起止时刻" width="170">
                <template #default="{ row }">
                  <strong class="tabular-nums">
                    {{ formatTimeHM(row.startAt) }} - {{ formatTimeHM(row.endAt) }}
                  </strong>
                </template>
              </el-table-column>
              <el-table-column label="乐观锁版本" width="105">
                <template #default="{ row }">
                  <el-tag size="small" effect="plain">v{{ row.version }}</el-tag>
                </template>
              </el-table-column>
              <el-table-column label="操作" width="120" align="right">
                <template #default="{ row }">
                  <el-button link type="primary" @click="openEditShift(row as Shift)">
                    编辑班次
                  </el-button>
                </template>
              </el-table-column>
            </el-table>
          </el-tab-pane>
        </el-tabs>
      </div>
    </template>

    <!-- 新增 / 编辑取餐时段弹窗 -->
    <el-dialog
      v-model="slotDialog"
      :title="
        editingSlotSnapshot
          ? `编辑取餐时段 #${editingSlotSnapshot.id}（v${editingSlotSnapshot.version}）`
          : '新增取餐时段'
      "
      width="440px"
    >
      <el-form label-position="top" @submit.prevent="saveSlot">
        <div class="readonly-meta tabular-nums">
          供餐日：<strong>{{ editingSlotSnapshot?.serviceDate ?? serviceDate }}</strong>
          <template v-if="editingSlotSnapshot">
            · 当前已占用：<strong>{{ editingSlotSnapshot.occupied }}</strong> 份
          </template>
        </div>

        <div class="form-2col">
          <el-form-item label="开始时刻 (HH:mm)" required>
            <el-input v-model="slotForm.startHM" placeholder="13:00" />
          </el-form-item>
          <el-form-item label="结束时刻 (HH:mm)" required>
            <el-input v-model="slotForm.endHM" placeholder="13:15" />
          </el-form-item>
        </div>
        <el-form-item label="时段最大预约份数" required>
          <el-input-number v-model="slotForm.quota" :min="1" :max="10000" style="width: 100%" />
        </el-form-item>
        <el-form-item label="开放状态">
          <el-switch v-model="slotForm.enabled" active-text="开放预约" inactive-text="停用" />
        </el-form-item>

        <el-alert
          v-if="slotValidationHint && !slotFormError"
          :title="slotValidationHint"
          type="warning"
          show-icon
          :closable="false"
          style="margin-bottom: 10px"
        />
        <el-alert
          v-if="slotFormError"
          :title="slotFormError"
          type="error"
          show-icon
          :closable="false"
        />
      </el-form>
      <template #footer>
        <el-button @click="slotDialog = false">关闭</el-button>
        <el-button
          type="primary"
          :loading="slotSaving"
          :disabled="slotEditStale"
          @click="saveSlot"
        >
          {{ slotEditStale ? '编辑已失效，请重新打开' : '保存时段' }}
        </el-button>
      </template>
    </el-dialog>

    <!-- 新增 / 编辑工位弹窗 -->
    <el-dialog
      v-model="stationDialog"
      :title="editingStationId ? '编辑制作工位' : '新增制作工位'"
      width="400px"
    >
      <el-form label-position="top" @submit.prevent="saveStation">
        <el-form-item label="工位名称" required>
          <el-input v-model="stationForm.name" placeholder="例如：炒制 2 号工位" />
        </el-form-item>
        <el-form-item label="启用状态">
          <el-switch v-model="stationForm.enabled" active-text="启用" inactive-text="停用" />
        </el-form-item>
        <el-alert
          v-if="stationFormError"
          :title="stationFormError"
          type="error"
          show-icon
          :closable="false"
        />
      </el-form>
      <template #footer>
        <el-button @click="stationDialog = false">取消</el-button>
        <el-button type="primary" :loading="stationSaving" @click="saveStation">保存工位</el-button>
      </template>
    </el-dialog>

    <!-- 新增 / 编辑工位班次弹窗 -->
    <el-dialog
      v-model="shiftDialog"
      :title="
        editingShiftSnapshot
          ? `编辑工位班次 #${editingShiftSnapshot.id}（v${editingShiftSnapshot.version}）`
          : '新增工位班次'
      "
      width="440px"
    >
      <el-form label-position="top" @submit.prevent="saveShift">
        <div class="readonly-meta tabular-nums">
          供餐日：<strong>{{ editingShiftSnapshot?.serviceDate ?? serviceDate }}</strong>
          <template v-if="editingShiftSnapshot">
            · 所属工位：
            <strong>
              {{
                stationMap.get(editingShiftSnapshot.stationId)?.name ||
                `工位 #${editingShiftSnapshot.stationId}`
              }}
            </strong>
            （不可修改）
          </template>
        </div>

        <el-form-item v-if="!editingShiftSnapshot" label="所属制作工位" required>
          <el-select v-model="shiftForm.stationId" placeholder="请选择启用中的工位" style="width: 100%">
            <el-option
              v-for="st in stations"
              :key="st.id"
              :label="st.enabled ? st.name : `${st.name}（已停用，不可排班）`"
              :value="st.id"
              :disabled="!st.enabled"
            />
          </el-select>
        </el-form-item>

        <div class="form-2col">
          <el-form-item label="班次开始 (HH:mm)" required>
            <el-input v-model="shiftForm.startHM" placeholder="10:30" />
          </el-form-item>
          <el-form-item label="班次结束 (HH:mm)" required>
            <el-input v-model="shiftForm.endHM" placeholder="13:30" />
          </el-form-item>
        </div>

        <el-alert
          v-if="shiftValidationHint && !shiftFormError"
          :title="shiftValidationHint"
          type="warning"
          show-icon
          :closable="false"
          style="margin-bottom: 10px"
        />
        <el-alert
          v-if="shiftFormError"
          :title="shiftFormError"
          type="error"
          show-icon
          :closable="false"
        />
      </el-form>
      <template #footer>
        <el-button @click="shiftDialog = false">关闭</el-button>
        <el-button
          type="primary"
          :loading="shiftSaving"
          :disabled="shiftEditStale"
          @click="saveShift"
        >
          {{ shiftEditStale ? '编辑已失效，请重新打开' : '保存班次' }}
        </el-button>
      </template>
    </el-dialog>
  </section>
</template>

<style scoped>
.admin-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.filter-bar {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 14px 18px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.filter-left,
.filter-right {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  align-items: center;
}

.kpi-strip {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.kpi-box {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.kpi-label {
  font-size: 12px;
  color: #6b7280;
}

.kpi-val {
  font-size: 18px;
  font-weight: 800;
  color: #111827;
}

.empty-card,
.table-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 16px;
}

.empty-card {
  padding: 40px 20px;
  text-align: center;
  color: #6b7280;
  font-size: 14px;
}

.tab-tip {
  font-size: 12px;
  color: #6b7280;
  margin-bottom: 12px;
}

.cap-cell {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.cap-row {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: #4b5563;
}

.station-cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 18px;
}

.station-box {
  background: #f8fafc;
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sb-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.sb-id {
  font-size: 12px;
  color: #6b7280;
}

.sb-variants {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sb-variant-chip {
  font-size: 11.5px;
  color: #374151;
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  padding: 3px 7px;
}

.sb-variant-empty {
  font-size: 11.5px;
  color: #9ca3af;
}

.sb-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  padding-top: 4px;
  border-top: 1px solid #e5e7eb;
}

.shift-head-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 10px;
}

.sub-heading {
  margin: 0;
  font-size: 14px;
  color: #111827;
}

.shift-sub-note {
  font-size: 12px;
  color: #6b7280;
}

.readonly-meta {
  background: #f8fafc;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 12.5px;
  color: #4b5563;
  margin-bottom: 12px;
}

.form-2col {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
</style>
