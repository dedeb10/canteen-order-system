import axios, {
  AxiosError,
  type AxiosAdapter,
  type AxiosInstance,
  type AxiosRequestConfig,
  type InternalAxiosRequestConfig,
} from 'axios'
import type { ApiEnvelope, ApiErrorData, ErrorReason } from '@/types/api'

/**
 * 统一业务与网络异常类型
 * 对应 openapi-m2-release.json 的 Error 及 M2 全部结构化 409/503 错误变体
 */
export class ApiError extends Error {
  readonly httpStatus: number
  readonly reason: ErrorReason | 'NETWORK_ERROR'
  readonly menuItemId?: string
  readonly expectedUnitPriceFen?: number
  readonly currentUnitPriceFen?: number
  readonly availableQty?: number
  readonly alternativeSlotIds?: string[]
  readonly currentState?: string

  constructor(options: {
    message: string
    httpStatus: number
    reason: ErrorReason | 'NETWORK_ERROR'
    menuItemId?: string
    expectedUnitPriceFen?: number
    currentUnitPriceFen?: number
    availableQty?: number
    alternativeSlotIds?: string[]
    currentState?: string
  }) {
    super(options.message)
    this.name = 'ApiError'
    this.httpStatus = options.httpStatus
    this.reason = options.reason
    this.menuItemId = options.menuItemId
    this.expectedUnitPriceFen = options.expectedUnitPriceFen
    this.currentUnitPriceFen = options.currentUnitPriceFen
    this.availableQty = options.availableQty
    this.alternativeSlotIds = options.alternativeSlotIds
    this.currentState = options.currentState
  }
}

export interface ExtendedAxiosRequestConfig extends AxiosRequestConfig {
  /** 静默检查登录态（如匿名页调用 GET /auth/me）时跳过 401 自动跳转 */
  skipUnauthorizedHandler?: boolean
  /** 业务组件自行处理 403 提示时跳过全局 403 通知 */
  skipForbiddenHandler?: boolean
}

export type UnauthorizedHandler = (error: ApiError, requestUrl?: string) => void
export type ForbiddenHandler = (error: ApiError, requestUrl?: string) => void

interface ClientCsrfState {
  token: string | null
  inflight: Promise<string> | null
}

const csrfStates = new WeakMap<AxiosInstance, ClientCsrfState>()
let primaryClientRef: AxiosInstance | null = null
let unauthorizedHandler: UnauthorizedHandler | null = null
let forbiddenHandler: ForbiddenHandler | null = null

function getClientState(client: AxiosInstance): ClientCsrfState {
  let state = csrfStates.get(client)
  if (!state) {
    state = { token: null, inflight: null }
    csrfStates.set(client, state)
  }
  return state
}

export function setPrimaryHttpClient(client: AxiosInstance | null): void {
  primaryClientRef = client
}

export function setCsrfToken(token: string | null, client?: AxiosInstance): void {
  const target = client ?? primaryClientRef
  if (!target) return
  getClientState(target).token = token
}

export function getCsrfTokenCache(client?: AxiosInstance): string | null {
  const target = client ?? primaryClientRef
  if (!target) return null
  return getClientState(target).token
}

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  unauthorizedHandler = handler
}

export function setForbiddenHandler(handler: ForbiddenHandler | null): void {
  forbiddenHandler = handler
}

export function isMutationMethod(method?: string): boolean {
  const upper = (method || 'GET').toUpperCase()
  return upper !== 'GET' && upper !== 'HEAD' && upper !== 'OPTIONS'
}

export function createHttpClient(options?: {
  baseURL?: string
  adapter?: AxiosAdapter
  isPrimary?: boolean
  /** 仅用于 M2–M4 演示 Mock 实例，避免演示接口干扰真实会话态 */
  suppressGlobalAuthHandlers?: boolean
}): AxiosInstance {
  const client = axios.create({
    baseURL: options?.baseURL ?? (import.meta.env.VITE_API_BASE_URL || '/api/v1'),
    timeout: 10000,
    withCredentials: true,
    adapter: options?.adapter,
    headers: {
      Accept: 'application/json',
    },
  })

  if (options?.isPrimary || !primaryClientRef) {
    primaryClientRef = client
  }

  // 除 GET/HEAD 外，所有请求（含 POST /student/slot-offers 和 /auth/login）均须携带 X-CSRF-Token
  client.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
    if (isMutationMethod(config.method)) {
      const token = await ensureCsrfToken(client)
      config.headers.set('X-CSRF-Token', token)
    }
    return config
  })

  function handleAuthStatus(
    status: number,
    apiErr: ApiError,
    reqCfg?: ExtendedAxiosRequestConfig,
  ) {
    const state = getClientState(client)
    if (status === 401) {
      state.token = null
      if (!options?.suppressGlobalAuthHandlers && !reqCfg?.skipUnauthorizedHandler) {
        unauthorizedHandler?.(apiErr, reqCfg?.url)
      }
    } else if (status === 403) {
      // CSRF 失效或权限变化时清空当前实例 CSRF 缓存，确保下次写请求重新领取
      state.token = null
      if (!options?.suppressGlobalAuthHandlers && !reqCfg?.skipForbiddenHandler) {
        forbiddenHandler?.(apiErr, reqCfg?.url)
      }
    }
  }

  client.interceptors.response.use(
    (response) => {
      const payload = response.data as ApiEnvelope<unknown>
      if (payload && typeof payload === 'object' && 'code' in payload) {
        if (payload.code === 1) {
          return {
            ...response,
            data: payload.data,
          }
        }
        const errData = (payload.data || {}) as Partial<ApiErrorData>
        const apiErr = new ApiError({
          message: payload.msg || '业务处理失败',
          httpStatus: response.status,
          reason: errData.reason || 'INVALID_INPUT',
          menuItemId: errData.menuItemId,
          expectedUnitPriceFen: errData.expectedUnitPriceFen,
          currentUnitPriceFen: errData.currentUnitPriceFen,
          availableQty: errData.availableQty,
          alternativeSlotIds: errData.alternativeSlotIds,
          currentState: errData.currentState,
        })
        handleAuthStatus(response.status, apiErr, response.config as ExtendedAxiosRequestConfig)
        throw apiErr
      }
      return response
    },
    (error: unknown) => {
      if (error instanceof ApiError) {
        return Promise.reject(error)
      }
      if (axios.isAxiosError(error)) {
        const axiosErr = error as AxiosError<Partial<ApiEnvelope<unknown>>>
        const status = axiosErr.response?.status ?? 0
        const body = axiosErr.response?.data as
          | { code?: number; msg?: string; data?: Partial<ApiErrorData> }
          | undefined
        const reqCfg = axiosErr.config as ExtendedAxiosRequestConfig | undefined

        const reason =
          body?.data?.reason ||
          (status === 401
            ? 'LOGIN_REQUIRED'
            : status === 403
              ? 'SCOPE_DENIED'
              : status === 404
                ? 'NOT_FOUND'
                : status === 503
                  ? 'RESOURCE_BUSY'
                  : 'NETWORK_ERROR')

        const apiErr = new ApiError({
          message: body?.msg || axiosErr.message || '网络请求失败',
          httpStatus: status,
          reason,
          menuItemId: body?.data?.menuItemId,
          expectedUnitPriceFen: body?.data?.expectedUnitPriceFen,
          currentUnitPriceFen: body?.data?.currentUnitPriceFen,
          availableQty: body?.data?.availableQty,
          alternativeSlotIds: body?.data?.alternativeSlotIds,
          currentState: body?.data?.currentState,
        })

        handleAuthStatus(status, apiErr, reqCfg)

        return Promise.reject(apiErr)
      }
      return Promise.reject(
        new ApiError({
          message: '未知请求错误',
          httpStatus: 0,
          reason: 'NETWORK_ERROR',
        }),
      )
    },
  )

  return client
}

export async function ensureCsrfToken(client: AxiosInstance, forceRefresh = false): Promise<string> {
  const state = getClientState(client)
  if (!forceRefresh && state.token) {
    return state.token
  }
  if (!forceRefresh && state.inflight) {
    return state.inflight
  }

  state.inflight = client
    .get<{ token: string }>('/auth/csrf')
    .then((res) => {
      const token = (res.data as unknown as { token: string }).token
      state.token = token
      return token
    })
    .finally(() => {
      state.inflight = null
    })

  return state.inflight
}

/**
 * 强类型请求解包辅助函数：经响应拦截器解包后，response.data 即为契约中的 data 字段。
 */
export async function requestData<T>(
  client: AxiosInstance,
  config: ExtendedAxiosRequestConfig,
): Promise<T> {
  const res = await client.request<T>(config)
  return res.data
}
