import type { ErrorCode } from '../shared/types'

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'AppError'
  }
}

export function mapHttpStatus(status: number): ErrorCode {
  if (status === 401 || status === 403) return 'auth'
  if (status === 404) return 'not_found'
  if (status === 429) return 'rate_limit'
  return 'server'
}

export function mapFetchError(err: unknown): AppError {
  if (err instanceof AppError) return err
  if (err instanceof Error && err.name === 'AbortError') {
    return new AppError('aborted', errorMessage('aborted'))
  }
  return new AppError('network', errorMessage('network'))
}

export function errorMessage(code: ErrorCode): string {
  switch (code) {
    case 'auth':
      return 'API Key 无效或没有访问权限'
    case 'not_found':
      return '接口地址或模型不存在'
    case 'rate_limit':
      return '请求过于频繁，请稍后再试'
    case 'server':
      return '服务端错误，请稍后再试'
    case 'network':
      return '网络连接失败，请检查网络或接口地址'
    case 'aborted':
      return '已停止生成'
  }
}

export function httpError(status: number): AppError {
  const code = mapHttpStatus(status)
  return new AppError(code, errorMessage(code))
}
