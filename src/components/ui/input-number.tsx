import * as React from "react"
import { Input } from "@/components/ui/input"

export interface InputNumberProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "defaultValue"> {
  value?: number
  defaultValue?: number
  min?: number
  max?: number
  step?: number
  onChange?: (value: number | null) => void
  className?: string
}

const InputNumber = React.forwardRef<HTMLInputElement, InputNumberProps>(
  ({ className, value, defaultValue, min, max, step = 1, onChange, ...props }, ref) => {
    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const newValue = e.target.value === "" ? null : Number(e.target.value)
      onChange?.(newValue)
    }

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "ArrowUp") {
        e.preventDefault()
        if (value !== undefined) {
          const newValue = value + step
          if (max === undefined || newValue <= max) {
            onChange?.(newValue)
          }
        }
      } else if (e.key === "ArrowDown") {
        e.preventDefault()
        if (value !== undefined) {
          const newValue = value - step
          if (min === undefined || newValue >= min) {
            onChange?.(newValue)
          }
        }
      }
    }

    const valueProps = value !== undefined
      ? { value: value.toString() }
      : { defaultValue: defaultValue?.toString() }

    return (
      <Input
        type="number"
        min={min}
        max={max}
        step={step}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        className={className}
        ref={ref}
        {...valueProps}
        {...props}
      />
    )
  }
)
InputNumber.displayName = "InputNumber"

export { InputNumber } 