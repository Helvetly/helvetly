/** The DOM or record ID named by the current fragment. An invalid escape names none. */
export function fragmentId() {
  try {
    return decodeURIComponent(window.location.hash.slice(1))
  } catch {
    return ''
  }
}
