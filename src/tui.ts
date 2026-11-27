/**
 * Minimal rows-based TUI primitives compatible with both omp (reactive pi-tui,
 * which accepts `{ render(width): string[], invalidate(), handleInput?(data) }`
 * objects without importing `@earendil-works/pi-tui`) and pi 1.0.
 */

export interface SimpleTheme {
  bg?(color: string, text: string): string
  fg(color: string, text: string): string
  bold(text: string): string
}

export interface RowsComponent {
  render(width: number): string[]
  invalidate(): void
  handleInput?(data: string): void
}

export interface SelectOption {
  value: string
  label: string
  description?: string
}

export interface MenuSettingItem {
  id: string
  label: string
  currentValue: string
  values?: string[]
  description?: string
  submenu?: (currentValue: string, done: (selectedValue?: string) => void) => RowsComponent
}

// eslint-disable-next-line no-control-regex -- stripping ANSI SGR sequences for display width
const ANSI_RE = /\x1b\[[0-9;]*m/g

const CSI = '\x1b['

function csiBody(data: string): string | undefined {
  return data.startsWith(CSI) ? data.slice(2) : undefined
}

/** Match legacy VT100 and Kitty CSI-u escape sequences across modern terminals (omp / Ghostty / iTerm2 / Kitty). */
export function isEscapeKey(data: string): boolean {
  if (data === '\x1b' || data === '\x03') return true
  const body = csiBody(data)
  if (!body) return false
  return /^27(?:;[\d:]+)?u$/.test(body) || /^99;5(?::\d+)?u$/.test(body)
}

export function isEnterKey(data: string): boolean {
  if (data === '\r' || data === '\n' || data === '\x1bOM') return true
  const body = csiBody(data)
  return body !== undefined && /^13(?:;[\d:]+)?u$/.test(body)
}

export function isBackspaceKey(data: string): boolean {
  if (data === '\x7f' || data === '\b') return true
  const body = csiBody(data)
  return body !== undefined && /^127(?:;[\d:]+)?u$/.test(body)
}

export function isSpaceKey(data: string): boolean {
  if (data === ' ') return true
  const body = csiBody(data)
  return body !== undefined && /^32(?:;[\d:]+)?u$/.test(body)
}

export function isUpKey(data: string): boolean {
  if (data === '\x1b[A' || data === '\x1bOA') return true
  const body = csiBody(data)
  return body !== undefined && /^1;[\d:]+A$/.test(body)
}

export function isDownKey(data: string): boolean {
  if (data === '\x1b[B' || data === '\x1bOB') return true
  const body = csiBody(data)
  return body !== undefined && /^1;[\d:]+B$/.test(body)
}

export function isRightKey(data: string): boolean {
  if (data === '\x1b[C' || data === '\x1bOC') return true
  const body = csiBody(data)
  return body !== undefined && /^1;[\d:]+C$/.test(body)
}

export function isLeftKey(data: string): boolean {
  if (data === '\x1b[D' || data === '\x1bOD') return true
  const body = csiBody(data)
  return body !== undefined && /^1;[\d:]+D$/.test(body)
}

function decodeCsiUPrintable(data: string): string | undefined {
  const body = csiBody(data)
  if (!body) return undefined
  const match = body.match(/^(\d+)(?:;(\d+))?u$/)
  if (!match) return undefined
  const code = Number(match[1])
  const mod = match[2] ? Number(match[2]) : 1
  // Only accept unmodified (1) or Shift-only (2) printable Unicode code points.
  if (mod !== 1 && mod !== 2) return undefined
  if (code < 32 || code === 0x7f) return undefined
  return String.fromCodePoint(code)
}

function isWideCodePoint(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3040 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff)
  )
}

function charWidth(ch: string): number {
  const cp = ch.codePointAt(0)
  if (cp === undefined || cp < 32 || cp === 0x7f) return 0
  return isWideCodePoint(cp) ? 2 : 1
}

export function visibleWidth(text: string): number {
  const plain = text.replace(ANSI_RE, '')
  let w = 0
  for (const ch of plain) w += charWidth(ch)
  return w
}

/**
 * Wrap a single line (preserving ANSI SGR escapes) to fit within `maxWidth` columns,
 * breaking at whitespace boundaries when possible so English words aren't split mid-word.
 */
export function wrapLine(line: string, maxWidth: number): string[] {
  const limit = Math.max(8, maxWidth)
  if (visibleWidth(line) <= limit) return [line]

  // Tokenize into ANSI sequences, whitespace runs, CJK wide chars, and non-space word runs.
  const tokens: Array<{ raw: string; width: number; isAnsi: boolean; isSpace: boolean }> = []
  let i = 0
  while (i < line.length) {
    if (line[i] === '\x1b' && line[i + 1] === '[') {
      const end = line.indexOf('m', i)
      if (end !== -1) {
        tokens.push({ raw: line.slice(i, end + 1), width: 0, isAnsi: true, isSpace: false })
        i = end + 1
        continue
      }
    }
    const cp = line.codePointAt(i)!
    const ch = String.fromCodePoint(cp)
    if (ch === ' ' || ch === '\t') {
      tokens.push({ raw: ch, width: 1, isAnsi: false, isSpace: true })
      i += ch.length
      continue
    }
    if (isWideCodePoint(cp)) {
      tokens.push({ raw: ch, width: 2, isAnsi: false, isSpace: false })
      i += ch.length
      continue
    }
    // Collect a contiguous Latin/symbol word token so it wraps cleanly as a unit.
    let word = ''
    let wordW = 0
    while (i < line.length) {
      if (line[i] === '\x1b' && line[i + 1] === '[') break
      const wcp = line.codePointAt(i)!
      const wch = String.fromCodePoint(wcp)
      if (wch === ' ' || wch === '\t' || isWideCodePoint(wcp)) break
      word += wch
      wordW += charWidth(wch)
      i += wch.length
    }
    if (word) tokens.push({ raw: word, width: wordW, isAnsi: false, isSpace: false })
  }

  const out: string[] = []
  let current = ''
  let currentWidth = 0
  let activeAnsi = ''

  const flush = () => {
    out.push(activeAnsi ? `${current}\x1b[0m` : current)
    current = activeAnsi
    currentWidth = 0
  }

  for (const tok of tokens) {
    if (tok.isAnsi) {
      current += tok.raw
      activeAnsi = tok.raw === '\x1b[0m' ? '' : activeAnsi + tok.raw
      continue
    }
    if (tok.isSpace) {
      if (currentWidth === 0) continue
      if (currentWidth + tok.width > limit) {
        flush()
      } else {
        current += tok.raw
        currentWidth += tok.width
      }
      continue
    }
    if (currentWidth + tok.width <= limit) {
      current += tok.raw
      currentWidth += tok.width
      continue
    }
    if (currentWidth > 0 && tok.width <= limit) {
      flush()
      current += tok.raw
      currentWidth += tok.width
      continue
    }
    // Word itself exceeds `limit`: hard-wrap by character.
    for (const ch of tok.raw) {
      const cw = charWidth(ch)
      if (currentWidth + cw > limit && currentWidth > 0) flush()
      current += ch
      currentWidth += cw
    }
  }

  if (currentWidth > 0 || out.length === 0) {
    out.push(activeAnsi ? `${current}\x1b[0m` : current)
  }
  return out
}

export function wrapLines(lines: readonly string[], width: number, indent = ''): string[] {
  const indentW = visibleWidth(indent)
  const inner = Math.max(8, width - indentW)
  const result: string[] = []
  for (const raw of lines) {
    for (const part of raw.split('\n')) {
      for (const wrapped of wrapLine(part, inner)) {
        result.push(`${indent}${wrapped}`)
      }
    }
  }
  return result
}

function padRow(row: string, width: number): string {
  const pad = Math.max(0, width - visibleWidth(row))
  return pad > 0 ? `${row}${' '.repeat(pad)}` : row
}

/** Format inline Markdown (`code`, **bold**, *italic*, [label](url)) into styled ANSI text. */
export function formatInlineMarkdown(text: string, theme?: SimpleTheme): string {
  // Split out inline code spans first so markers inside backticks are left literal.
  const parts = text.split(/(`[^`\n]+`)/g)
  return parts
    .map((part) => {
      if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
        const inner = part.slice(1, -1)
        return theme ? theme.fg('success', inner) : inner
      }
      let styled = part
      styled = styled.replace(/\[([^\]\n]+)\]\(([^)\n]+)\)/g, (_m, label: string) =>
        theme ? theme.fg('accent', label) : label
      )
      styled = styled.replace(/\*\*([^*\n]+)\*\*/g, (_m, inner: string) =>
        theme ? theme.bold(inner) : inner
      )
      styled = styled.replace(
        /(^|[^\w*])\*([^*\n]+)\*(?!\*)/g,
        (_m, lead: string, inner: string) =>
          theme ? `${lead}\x1b[3m${inner}\x1b[23m` : `${lead}${inner}`
      )
      return styled
    })
    .join('')
}

function renderFormattedLine(
  line: string,
  width: number,
  prefix: string,
  theme?: SimpleTheme
): string[] {
  const prefixW = visibleWidth(prefix)
  const innerWidth = Math.max(8, width - prefixW)

  const bullet = line.match(/^(\s*)[-*]\s+(.*)$/)
  if (bullet) {
    const leadSpaces = bullet[1]
    const marker = theme ? theme.fg('accent', '• ') : '• '
    const firstIndent = `${prefix}${leadSpaces}${marker}`
    const contIndent = `${prefix}${leadSpaces}  `
    const bodyWidth = Math.max(8, width - visibleWidth(firstIndent))
    const wrapped = wrapLine(formatInlineMarkdown(bullet[2], theme), bodyWidth)
    return wrapped.map((w, idx) => `${idx === 0 ? firstIndent : contIndent}${w}`)
  }

  const heading = line.match(/^(#{1,6})\s+(.*)$/)
  if (heading) {
    const content = formatInlineMarkdown(heading[2], theme)
    const styled = theme ? theme.fg('accent', theme.bold(content)) : content
    return wrapLine(styled, innerWidth).map((w) => `${prefix}${w}`)
  }

  if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
    const rule = '─'.repeat(Math.min(innerWidth, 40))
    return [`${prefix}${theme ? theme.fg('dim', rule) : rule}`]
  }

  const formatted = formatInlineMarkdown(line, theme)
  return wrapLine(formatted, innerWidth).map((w) => `${prefix}${w}`)
}

/** Render lightweight Markdown cleanly (inline bold/italic/code/links, bullets, blockquotes, fences). */
export function renderMarkdownLines(
  markdown: string,
  width: number,
  theme?: SimpleTheme
): string[] {
  const result: string[] = []
  let inCode = false
  for (const rawLine of markdown.split('\n')) {
    if (/^\s*(```|~~~)/.test(rawLine)) {
      inCode = !inCode
      result.push(...wrapLines([theme ? theme.fg('dim', rawLine) : rawLine], width))
      continue
    }
    if (inCode) {
      result.push(...wrapLines([theme ? theme.fg('muted', rawLine) : rawLine], width))
      continue
    }
    if (rawLine.startsWith('> ')) {
      const body = rawLine.slice(2)
      const prefix = theme ? theme.fg('accent', '│ ') : '│ '
      result.push(...renderFormattedLine(body, width, prefix, theme))
      continue
    }
    if (rawLine.trim() === '>') {
      result.push(theme ? theme.fg('accent', '│') : '│')
      continue
    }
    result.push(...renderFormattedLine(rawLine, width, '', theme))
  }
  return result
}

/** Create a static rows component with optional horizontal padding and background fill. */
export function createRowsBox(
  buildLines: (innerWidth: number) => string[],
  options?: { padX?: number; bg?: (line: string) => string }
): RowsComponent {
  const padX = options?.padX ?? 1
  const padStr = ' '.repeat(padX)
  return {
    render(width: number): string[] {
      const innerWidth = Math.max(8, width - padX * 2)
      const lines = buildLines(innerWidth)
      return lines.map((line) => {
        const padded = padRow(`${padStr}${line}`, width)
        return options?.bg ? options.bg(padded) : padded
      })
    },
    invalidate() {}
  }
}

/** Single-line text input with cursor editing, Enter submit, and Escape cancel. */
export class TextInputComponent implements RowsComponent {
  value = ''
  cursor = 0
  onSubmit?: (value: string) => void
  onEscape?: () => void

  setValue(next: string): void {
    this.value = next
    this.cursor = next.length
  }

  render(width: number): string[] {
    const before = this.value.slice(0, this.cursor)
    const after = this.value.slice(this.cursor)
    const display = ` > ${before}▌${after}`
    return wrapLines([display], width)
  }

  invalidate(): void {}

  handleInput(data: string): void {
    if (isEnterKey(data)) {
      this.onSubmit?.(this.value)
      return
    }
    if (isEscapeKey(data)) {
      this.onEscape?.()
      return
    }
    if (isBackspaceKey(data)) {
      if (this.cursor > 0) {
        this.value = this.value.slice(0, this.cursor - 1) + this.value.slice(this.cursor)
        this.cursor--
      }
      return
    }
    if (isLeftKey(data)) {
      this.cursor = Math.max(0, this.cursor - 1)
      return
    }
    if (isRightKey(data)) {
      this.cursor = Math.min(this.value.length, this.cursor + 1)
      return
    }
    if (data === '\x01') {
      this.cursor = 0
      return
    }
    if (data === '\x05') {
      this.cursor = this.value.length
      return
    }
    if (data === '\x15') {
      this.value = ''
      this.cursor = 0
      return
    }
    const csiPrintable = decodeCsiUPrintable(data)
    if (csiPrintable) {
      this.value = this.value.slice(0, this.cursor) + csiPrintable + this.value.slice(this.cursor)
      this.cursor += csiPrintable.length
      return
    }
    // Ignore other escape/control sequences; insert printable text (including pasted strings).
    if (data.startsWith('\x1b')) return
    const printable = [...data]
      .filter((ch) => {
        const cp = ch.codePointAt(0) ?? 0
        return cp >= 32 && cp !== 0x7f
      })
      .join('')
    if (!printable) return
    this.value = this.value.slice(0, this.cursor) + printable + this.value.slice(this.cursor)
    this.cursor += printable.length
  }
}

/** Scrollable single-select list compatible with both omp and pi. */
export class SelectListComponent implements RowsComponent {
  private selected = 0
  private readonly items: readonly SelectOption[]
  private readonly maxVisible: number
  private readonly theme: SimpleTheme
  onSelect?: (item: SelectOption) => void
  onCancel?: () => void

  constructor(items: readonly SelectOption[], maxVisible: number, theme: SimpleTheme) {
    this.items = items
    this.maxVisible = Math.max(1, maxVisible)
    this.theme = theme
  }

  setSelectedIndex(index: number): void {
    if (this.items.length === 0) return
    this.selected = Math.max(0, Math.min(index, this.items.length - 1))
  }

  render(width: number): string[] {
    if (this.items.length === 0) return [this.theme.fg('muted', ' (no items)')]
    const start = Math.max(
      0,
      Math.min(this.selected - Math.floor(this.maxVisible / 2), this.items.length - this.maxVisible)
    )
    const end = Math.min(this.items.length, start + this.maxVisible)
    const rows: string[] = []
    for (let i = start; i < end; i++) {
      const item = this.items[i]
      const active = i === this.selected
      const prefix = active ? this.theme.fg('accent', ' ▸ ') : '   '
      const label = active ? this.theme.fg('accent', this.theme.bold(item.label)) : item.label
      const desc = item.description ? `  ${this.theme.fg('muted', item.description)}` : ''
      rows.push(...wrapLines([`${prefix}${label}${desc}`], width))
    }
    return rows
  }

  invalidate(): void {}

  handleInput(data: string): void {
    if (isUpKey(data) || data === 'k') {
      if (this.items.length > 0) {
        this.selected = (this.selected - 1 + this.items.length) % this.items.length
      }
      return
    }
    if (isDownKey(data) || data === 'j') {
      if (this.items.length > 0) {
        this.selected = (this.selected + 1) % this.items.length
      }
      return
    }
    if (isEnterKey(data)) {
      const item = this.items[this.selected]
      if (item) this.onSelect?.(item)
      return
    }
    if (isEscapeKey(data) || data === 'q') {
      this.onCancel?.()
    }
  }
}

/** Interactive settings menu supporting inline value cycling and nested submenus. */
export class SettingsMenuComponent implements RowsComponent {
  private selected = 0
  private activeSubmenu: RowsComponent | undefined
  private readonly items: MenuSettingItem[]
  private readonly theme: SimpleTheme
  private readonly onChange: (id: string, newValue: string) => void
  private readonly onClose: () => void

  constructor(
    items: MenuSettingItem[],
    theme: SimpleTheme,
    onChange: (id: string, newValue: string) => void,
    onClose: () => void
  ) {
    this.items = items
    this.theme = theme
    this.onChange = onChange
    this.onClose = onClose
  }

  render(width: number): string[] {
    if (this.activeSubmenu) return this.activeSubmenu.render(width)

    const rows: string[] = [this.theme.fg('accent', this.theme.bold(' ✏ Language learning')), '']
    const labelCol = Math.max(...this.items.map((i) => i.label.length), 18) + 2

    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i]
      const active = i === this.selected
      const prefix = active ? this.theme.fg('accent', ' ▸ ') : '   '
      const paddedLabel = item.label.padEnd(labelCol, ' ')
      const label = active ? this.theme.fg('accent', this.theme.bold(paddedLabel)) : paddedLabel
      const val = active
        ? this.theme.fg('success', item.currentValue)
        : this.theme.fg('muted', item.currentValue)
      rows.push(...wrapLines([`${prefix}${label}${val}`], width))
    }

    const current = this.items[this.selected]
    if (current?.description) {
      rows.push('')
      rows.push(...wrapLines([this.theme.fg('muted', current.description)], width, ' '))
    }
    rows.push('')
    rows.push(
      ...wrapLines([this.theme.fg('dim', ' ↑↓ navigate · enter/space change · esc close')], width)
    )
    return rows
  }

  invalidate(): void {
    this.activeSubmenu?.invalidate()
  }

  handleInput(data: string): void {
    if (this.activeSubmenu) {
      this.activeSubmenu.handleInput?.(data)
      return
    }
    if (isUpKey(data) || data === 'k') {
      this.selected = (this.selected - 1 + this.items.length) % this.items.length
      return
    }
    if (isDownKey(data) || data === 'j') {
      this.selected = (this.selected + 1) % this.items.length
      return
    }
    if (isEscapeKey(data) || data === 'q') {
      this.onClose()
      return
    }

    const item = this.items[this.selected]
    if (!item) return

    if (item.values && item.values.length > 0) {
      if (isEnterKey(data) || isSpaceKey(data) || isRightKey(data)) {
        const idx = item.values.indexOf(item.currentValue)
        const next = item.values[(idx + 1) % item.values.length]
        item.currentValue = next
        this.onChange(item.id, next)
        return
      }
      if (isLeftKey(data)) {
        const idx = item.values.indexOf(item.currentValue)
        const next = item.values[(idx - 1 + item.values.length) % item.values.length]
        item.currentValue = next
        this.onChange(item.id, next)
        return
      }
    }

    if ((isEnterKey(data) || isSpaceKey(data)) && item.submenu) {
      this.activeSubmenu = item.submenu(item.currentValue, (newValue) => {
        this.activeSubmenu = undefined
        if (newValue !== undefined) {
          item.currentValue = newValue
          this.onChange(item.id, newValue)
        }
      })
    }
  }
}
