import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'

export interface SelectOption<T extends string = string> {
  value: T
  label: string
}

interface SelectProps<T extends string> {
  value: T
  options: ReadonlyArray<SelectOption<T>>
  onChange: (value: T) => void
  /** id of the visible label that names this control. */
  labelledBy?: string
  title?: string
}

/**
 * Single-choice dropdown after the "Select" component in the Figma kit:
 * 48px pill trigger, 20px radius option list with 36px rows, check on the
 * selected row. Focus stays on the trigger (combobox pattern).
 */
export default function Select<T extends string>({
  value,
  options,
  onChange,
  labelledBy,
  title,
}: SelectProps<T>) {
  const [open, setOpen] = useState(false)
  const selectedIndex = Math.max(0, options.findIndex((o) => o.value === value))
  const [active, setActive] = useState(selectedIndex)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listId = useId()
  const valueId = `${listId}-value`
  const selected = options[selectedIndex]
  const last = options.length - 1

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  const openList = () => {
    setActive(selectedIndex)
    setOpen(true)
  }

  const commit = (index: number) => {
    const option = options[index]
    if (option) onChange(option.value)
    setOpen(false)
    // Clicking an option drops focus to <body>; hand it back to the trigger.
    triggerRef.current?.focus({ preventScroll: true })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        if (open) setActive((i) => Math.min(last, i + 1))
        else openList()
        break
      case 'ArrowUp':
        event.preventDefault()
        if (open) setActive((i) => Math.max(0, i - 1))
        else openList()
        break
      case 'Home':
        if (open) {
          event.preventDefault()
          setActive(0)
        }
        break
      case 'End':
        if (open) {
          event.preventDefault()
          setActive(last)
        }
        break
      case 'Enter':
      case ' ':
        if (open) {
          event.preventDefault()
          commit(active)
        }
        break
      case 'Escape':
        if (open) {
          // Close the list only; keep the surrounding panel open.
          event.preventDefault()
          event.stopPropagation()
          setOpen(false)
        }
        break
      case 'Tab':
        if (open) setOpen(false)
        break
    }
  }

  return (
    <div ref={rootRef} className="select" data-open={open || undefined}>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        className="select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-labelledby={labelledBy ? `${labelledBy} ${valueId}` : undefined}
        aria-activedescendant={open ? `${listId}-opt-${active}` : undefined}
        title={title}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKeyDown}
      >
        <span id={valueId} className="select-value">
          {selected?.label}
        </span>
        <span className="select-caret" aria-hidden="true">
          <svg viewBox="0 0 20 20" fill="none">
            <path
              d="M5 8l5 5 5-5"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </button>

      {/* Kept mounted so the list can unfold and fold back like the social
          dock: the clip grows from 0fr while the rows resolve out of a blur. */}
      <div className="select-pop" aria-hidden={!open}>
        <div className="select-clip">
          <ul id={listId} role="listbox" className="select-list" aria-labelledby={labelledBy}>
            {options.map((option, index) => {
              const isSelected = option.value === value
              return (
                <li
                  key={option.value}
                  id={`${listId}-opt-${index}`}
                  role="option"
                  aria-selected={isSelected}
                  className="select-option"
                  data-active={index === active || undefined}
                  style={{ '--i': index } as CSSProperties}
                  onPointerDown={(event) => event.preventDefault()}
                  onPointerEnter={() => setActive(index)}
                  onClick={() => commit(index)}
                >
                  <span className="select-option-label">{option.label}</span>
                  {isSelected && (
                    <svg className="select-check" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                      <path
                        d="M4.5 10.3l3.6 3.7 7.4-7.4"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    </div>
  )
}
