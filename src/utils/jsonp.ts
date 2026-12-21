let seq = 0

/**
 * JSONP loader for QQ Music endpoints. They have no CORS headers but accept
 * `format=jsonp&callback=...`, which lets a static site read them directly.
 */
export function jsonp<T>(url: string, timeout = 8000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const cb = `__jsonp_${Date.now()}_${seq++}`
    const script = document.createElement('script')
    script.async = true

    const cleanup = () => {
      window.clearTimeout(timer)
      try {
        delete (window as unknown as Record<string, unknown>)[cb]
      } catch {
        /* noop */
      }
      script.remove()
    }

    const timer = window.setTimeout(() => {
      cleanup()
      reject(new Error('jsonp timeout'))
    }, timeout)

    ;(window as unknown as Record<string, unknown>)[cb] = (data: T) => {
      cleanup()
      resolve(data)
    }

    script.onerror = () => {
      cleanup()
      reject(new Error('jsonp error'))
    }

    script.src = `${url}${url.includes('?') ? '&' : '?'}format=jsonp&callback=${cb}`
    document.head.appendChild(script)
  })
}
