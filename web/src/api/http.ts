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
 * 对应 openapi-v0.2.0.json 的 Error schema（code=0, msg, data.reason）
 */
export class ApiError extends Error {
  readonly httpStatus: number
  readonly reason: ErrorReason | 'NETWORK_ERROR'
  readonly alternativeSlotIds?: string[]
  readonly currentState?: string

  constructor(options: {
    message: string
    httpStatus: number
    reason: ErrorReason | 'NETWORK_ERROR'
    alternativeSlotIds?: string[]
    currentState?: string
  }) {
    super(options.message)
    this.name = 'ApiError'
    this.httpStatus = options.httpStatus
    this.reason = options.reason
    this.alternativeSlotIds = options.alternativeSlotIds
    this.currentState = options.currentState
  }
}

let csrfTokenCache: string | null = null
let csrfInflight: Promise<string> | null = null
let unauthorizedHandler: (() => void) | null = null

export function setCsrfToken(token: string | null): void {
  csrfTokenCache = token
}

export function getCsrfTokenCache(): string | null {
  return csrfTokenCache
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler
}

export function isMutationMethod(method?: string): boolean {
  const upper = (method || 'GET').toUpperCase()
  return upper !== 'GET' && upper !== 'HEAD' && upper !== 'OPTIONS'
}

export function createHttpClient(options?: {
  baseURL?: string
  adapter?: AxiosAdapter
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

  // 除 GET/HEAD 外，所有请求（含 POST /student/slot-offers 和 /auth/login）均须携带 X-CSRF-Token
  client.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
    if (isMutationMethod(config.method)) {
      const token = await ensureCsrfToken(client)
      config.headers.set('X-CSRF-Token', token)
    }
    return config
  })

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
        throw new ApiError({
          message: payload.msg || '业务处理失败',
          httpStatus: response.status,
          reason: errData.reason || 'INVALID_INPUT',
          alternativeSlotIds: errData.alternativeSlotIds,
          currentState: errData.currentState,
        })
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

        if (status === 401) {
          csrfTokenCache = null
          unauthorizedHandler?.()
        } else if (status === 403) {
          // CSRF 失效或权限变化时清空本地 CSRF 缓存，确保下次写请求重新领取
          csrfTokenCache = null
        }

        const reason =
          body?.data?.reason ||
          (status === 401
            ? 'LOGIN_REQUIRED'
            : status === 403
              ? 'SCOPE_DENIED'
              : status === 404
                ? 'NOT_FOUND'
                : 'NETWORK_ERROR')

        return Promise.reject(
          new ApiError({
            message: body?.msg || axiosErr.message || '网络请求失败',
            httpStatus: status,
            reason,
            alternativeSlotIds: body?.data?.alternativeSlotIds,
            currentState: body?.data?.currentState,
          }),
        )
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
  if (!forceRefresh && csrfTokenCache) {
    return csrfTokenCache
  }
  if (!forceRefresh && csrfInflight) {
    return csrfInflight
  }

  csrfInflight = client
    .get<{ token: string }>('/auth/csrf')
    .then((res) => {
      const token = (res.data as unknown as { token: string }).token
      csrfTokenCache = token
      return token
    })
    .finally(() => {
      csrfInflight = null
    })

  return csrfInflight
}

/**
 * 强类型请求解包辅助函数：经响应拦截器解包后，response.data 即为契约中的 data 字段。
 */
export async function requestData<T>(client: AxiosInstance, config: AxiosRequestConfig): Promise<T> {
  const res = await client.request<T>(config)
  return res.data
}
