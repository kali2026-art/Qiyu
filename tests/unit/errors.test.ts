import { describe, expect, it } from 'vitest'
import {
  AppError,
  errorMessage,
  mapFetchError,
  mapHttpStatus
} from '../../src/main/errors'

describe('mapHttpStatus', () => {
  it('把鉴权类状态码映射为 auth', () => {
    expect(mapHttpStatus(401)).toBe('auth')
    expect(mapHttpStatus(403)).toBe('auth')
  })

  it('映射 404、429 与 5xx', () => {
    expect(mapHttpStatus(404)).toBe('not_found')
    expect(mapHttpStatus(429)).toBe('rate_limit')
    expect(mapHttpStatus(500)).toBe('server')
    expect(mapHttpStatus(503)).toBe('server')
  })

  it('其余 4xx 归入 server', () => {
    expect(mapHttpStatus(418)).toBe('server')
  })
})

describe('mapFetchError', () => {
  it('AbortError 映射为 aborted', () => {
    const error = new Error('aborted')
    error.name = 'AbortError'

    expect(mapFetchError(error).code).toBe('aborted')
  })

  it('普通异常映射为 network', () => {
    expect(mapFetchError(new Error('ECONNREFUSED')).code).toBe('network')
  })

  it('AppError 原样返回', () => {
    const original = new AppError('rate_limit', '太快了')

    expect(mapFetchError(original)).toBe(original)
  })
})

describe('errorMessage', () => {
  it('为每个错误码返回中文文案', () => {
    expect(errorMessage('auth')).toContain('API Key')
    expect(errorMessage('not_found')).toContain('不存在')
    expect(errorMessage('rate_limit')).toContain('频繁')
    expect(errorMessage('server')).toContain('服务端')
    expect(errorMessage('network')).toContain('网络')
    expect(errorMessage('aborted')).toContain('停止')
  })
})
