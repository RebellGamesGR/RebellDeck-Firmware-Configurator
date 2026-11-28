import * as React from 'react'
import { cn } from '../../lib/utils'

export interface SwitchProps extends React.InputHTMLAttributes<HTMLInputElement> {}

const Switch = React.forwardRef<HTMLInputElement, SwitchProps>(
  ({ className, ...props }, ref) => (
    <input
      type="checkbox"
      role="switch"
      className={cn(
        'peer h-6 w-11 appearance-none rounded-full border border-input bg-background shadow-sm transition-all',
        'checked:bg-primary checked:border-primary',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
        'disabled:cursor-not-allowed disabled:opacity-50',
        'after:content-[""] after:absolute after:top-[2px] after:left-[2px] after:h-5 after:w-5 after:rounded-full after:bg-background after:shadow-sm after:transition-transform',
        'peer-checked:after:translate-x-full',
        className
      )}
      ref={ref}
      {...props}
    />
  )
)
Switch.displayName = 'Switch'

export { Switch }