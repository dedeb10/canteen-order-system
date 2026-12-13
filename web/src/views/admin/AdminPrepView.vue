<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { adminApi, isFutureMockEnabled, kitchenApi } from '@/api/client'
import { loadAuthorizedStalls } from '@/composables/useAuthorizedStalls'
import { useSessionStore } from '@/stores/session'
import type { Batch, Shift, Slot, Stall, Station } from '@/types/api'
import { BATCH_STATE_LABELS, formatTimeHM, formatTimeHMS, getDefaultServiceDate } from '@/utils/format'

const router = useRouter()
const session = useSessionStore()

const stalls = ref<Stall[]>([])
const selectedStallId = ref('')
const serviceDate = ref(getDefaultServiceDate(isFutureMockEnabled))
const activeTab = ref<'slots' | 'stations' | 'batches'>('slots')

const slots = ref<Slot[]>([])
const stations = ref<Station[]>([])
const shifts = ref<Shift[]>([])
const batches = ref<Batch[]>([])

const stationDialog = ref(false)
const stationForm = reactive({ name: '', enabled: true })

const slotDialog = ref(false)
const editingSlot = ref<Slot | null>(null)
const slotForm = reactive({ startHM: '13:00', endHM: '13:15', quota: 40, enabled: true })

const stationMap = computed(() => {
  const m = new Map<string, string>()
  stations.value.forEach((s) => m.set(s.id, s.name))
  return m
})

async function loadPrepData() {
  if (!selectedStallId.value) return
  const [slotList, stationList, shiftList, board] = await Promise.all([
    adminApi.listSlots(selectedStallId.value, serviceDate.value),
    adminApi.listStations(selectedStallId.value),
    adminApi.listShifts(selectedStallId.value, serviceDate.value),
    kitchenApi.getBoard(selectedStallId.value, serviceDate.value),
  ])
  slots.value = slotList
  stations.value = stationList
  shifts.value = shiftList
  batches.value = board.batches
}

function openCreateSlot() {
  editingSlot.value = null
  slotForm.startHM = '13:00'
  slotForm.endHM = '13:15'
  slotForm.quota = 40
  slotForm.enabled = true
  slotDialog.value = true
}

function openEditSlot(slot: Slot) {
  editingSlot.value = slot
  slotForm.startHM = formatTimeHM(slot.startAt)
  slotForm.endHM = formatTimeHM(slot.endAt)
  slotForm.quota = slot.quota
  slotForm.enabled = slot.enabled
  slotDialog.value = true
}

async function saveSlot() {
  const startAt = `${serviceDate.value}T${slotForm.startHM}:00+08:00`
  const endAt = `${serviceDate.value}T${slotForm.endHM}:00+08:00`
  if (editingSlot.value) {
    await adminApi.updateSlot(selectedStallId.value, editingSlot.value.id, {
      startAt,
      endAt,
      quota: slotForm.quota,
      enabled: slotForm.enabled,
      version: editingSlot.value.version,
    })
  } else {
    await adminApi.createSlot(selectedStallId.value, {
      serviceDate: serviceDate.value,
      startAt,
      endAt,
      quota: slotForm.quota,
      enabled: slotForm.enabled,
    })
  }
  slotDialog.value = false
  await loadPrepData()
}

async function saveStation() {
  if (!stationForm.name.trim()) return
  await adminApi.createStation(selectedStallId.value, {
    name: stationForm.name.trim(),
    enabled: stationForm.enabled,
  })
  stationForm.name = ''
  stationDialog.value = false
  await loadPrepData()
}

function slotUsagePercent(slot: Slot): number {
  if (slot.quota <= 0) return 0
  return Math.min(100, Math.round((slot.occupied / slot.quota) * 100))
}

watch([selectedStallId, serviceDate], loadPrepData)

onMounted(async () => {
  await session.ensureInitialized()
  const { stalls: allowed } = await loadAuthorizedStalls(session.account)
  stalls.value = allowed
  if (allowed.length > 0) {
    selectedStallId.value = allowed[0].id
  }
})
</script>

<template>
  <section class="admin-page">
    <el-alert
      v-if="isFutureMockEnabled"
      title="M1 阶段提示：「制作工位」已接入 M1 真实后端接口，取餐时段、工位班次与排程批次监控将在 M2/M4 阶段接入（当前展示契约演示数据）。"
      type="info"
      show-icon
      :closable="false"
    />

    <div class="filter-bar">
      <div class="filter-left">
        <el-select v-model="selectedStallId" style="width: 190px">
          <el-option v-for="s in stalls" :key="s.id" :label="`#${s.id} ${s.name}`" :value="s.id" />
        </el-select>
        <el-date-picker
          v-model="serviceDate"
          type="date"
          value-format="YYYY-MM-DD"
          :clearable="false"
          style="width: 150px"
        />
      </div>
      <div class="filter-right">
        <el-button @click="router.push('/kitchen')">打开后厨 KDS 大屏</el-button>
        <el-button v-if="activeTab === 'slots'" type="primary" @click="openCreateSlot">
          新增取餐时段
        </el-button>
        <el-button v-if="activeTab === 'stations'" type="primary" @click="stationDialog = true">
          新增制作工位
        </el-button>
      </div>
    </div>

    <div class="table-card">
      <el-tabs v-model="activeTab">
        <el-tab-pane label="取餐时段容量" name="slots">
          <el-table :data="slots" stripe>
            <el-table-column prop="id" label="时段 ID" width="95" />
            <el-table-column label="取餐窗口" width="160">
              <template #default="{ row }">
                <strong class="tabular-nums">
                  {{ formatTimeHM(row.startAt) }} - {{ formatTimeHM(row.endAt) }}
                </strong>
              </template>
            </el-table-column>
            <el-table-column label="预约饱和度" min-width="230">
              <template #default="{ row }">
                <div class="cap-cell tabular-nums">
                  <div class="cap-row">
                    <span>已占 {{ row.occupied }} / {{ row.quota }} 份</span>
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
            <el-table-column label="状态" width="110">
              <template #default="{ row }">
                <el-tag :type="row.enabled ? 'success' : 'info'" size="small">
                  {{ row.enabled ? '开放预约' : '已停用' }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="120" align="right">
              <template #default="{ row }">
                <el-button link type="primary" @click="openEditSlot(row as Slot)">调整配额</el-button>
              </template>
            </el-table-column>
          </el-table>
        </el-tab-pane>

        <el-tab-pane label="制作工位与班次" name="stations">
          <div class="station-cards">
            <div v-for="st in stations" :key="st.id" class="station-box">
              <div class="sb-head">
                <strong>{{ st.name }}</strong>
                <el-tag :type="st.enabled ? 'success' : 'info'" size="small">
                  {{ st.enabled ? '运行中' : '停用' }}
                </el-tag>
              </div>
              <div class="sb-sub">工位 ID #{{ st.id }}</div>
            </div>
          </div>

          <h4 class="sub-heading">当日工位可排班次（{{ serviceDate }}）</h4>
          <el-table :data="shifts" stripe>
            <el-table-column prop="id" label="班次 ID" width="100" />
            <el-table-column label="所属工位" width="180">
              <template #default="{ row }">{{ stationMap.get(row.stationId) || row.stationId }}</template>
            </el-table-column>
            <el-table-column label="可排起止时刻" min-width="200">
              <template #default="{ row }">
                <span class="tabular-nums">
                  {{ formatTimeHM(row.startAt) }} - {{ formatTimeHM(row.endAt) }}
                </span>
              </template>
            </el-table-column>
            <el-table-column label="乐观锁" width="100">
              <template #default="{ row }">
                <el-tag size="small" effect="plain">v{{ row.version }}</el-tag>
              </template>
            </el-table-column>
          </el-table>
        </el-tab-pane>

        <el-tab-pane label="实时排程批次监控" name="batches">
          <el-table :data="batches" stripe>
            <el-table-column prop="id" label="批次 ID" width="95" />
            <el-table-column prop="stationName" label="工位" width="145" />
            <el-table-column label="菜品与规格" min-width="180">
              <template #default="{ row }">{{ row.dishName }}（{{ row.specLabel }}）</template>
            </el-table-column>
            <el-table-column label="倒排计划时段" width="145">
              <template #default="{ row }">
                <span class="tabular-nums">
                  {{ formatTimeHM(row.planStart) }} - {{ formatTimeHM(row.planEnd) }}
                </span>
              </template>
            </el-table-column>
            <el-table-column label="已付 / 待付预留" width="145">
              <template #default="{ row }">
                <span class="tabular-nums">
                  已付 {{ row.paidQty }} ·
                  <strong :style="{ color: row.heldQty > 0 ? '#dc2626' : '#6b7280' }">
                    预留 {{ row.heldQty }}
                  </strong>
                </span>
              </template>
            </el-table-column>
            <el-table-column label="状态" width="120">
              <template #default="{ row }">
                <el-tag
                  size="small"
                  :type="row.state === 'STARTED' ? 'primary' : row.state === 'CLOSED' ? 'success' : 'warning'"
                >
                  {{ BATCH_STATE_LABELS[row.state as 'PLANNED' | 'STARTED' | 'CLOSED'] }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="实际开工" width="115">
              <template #default="{ row }">
                <span class="tabular-nums">{{ formatTimeHMS(row.startedAt) }}</span>
              </template>
            </el-table-column>
          </el-table>
        </el-tab-pane>
      </el-tabs>
    </div>

    <el-dialog v-model="slotDialog" :title="editingSlot ? '调整取餐时段配额' : '新增取餐时段'" width="420px">
      <el-form label-position="top">
        <div class="form-2col">
          <el-form-item label="开始时刻 (HH:mm)">
            <el-input v-model="slotForm.startHM" placeholder="13:00" />
          </el-form-item>
          <el-form-item label="结束时刻 (HH:mm)">
            <el-input v-model="slotForm.endHM" placeholder="13:15" />
          </el-form-item>
        </div>
        <el-form-item label="时段最大预约份数">
          <el-input-number
            v-model="slotForm.quota"
            :min="editingSlot ? editingSlot.occupied : 1"
            :max="300"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="开放状态">
          <el-switch v-model="slotForm.enabled" active-text="开放" inactive-text="停用" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="slotDialog = false">取消</el-button>
        <el-button type="primary" @click="saveSlot">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="stationDialog" title="新增制作工位" width="400px">
      <el-form label-position="top">
        <el-form-item label="工位名称">
          <el-input v-model="stationForm.name" placeholder="例如：炒制 2 号工位" />
        </el-form-item>
        <el-form-item label="启用状态">
          <el-switch v-model="stationForm.enabled" active-text="启用" inactive-text="停用" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="stationDialog = false">取消</el-button>
        <el-button type="primary" @click="saveStation">保存</el-button>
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
}

.table-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 16px;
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
}

.sb-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.sb-sub {
  font-size: 12px;
  color: #6b7280;
  margin-top: 6px;
}

.sub-heading {
  margin: 0 0 10px;
  font-size: 14px;
  color: #111827;
}

.form-2col {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
</style>
