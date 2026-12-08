import type { ComponentChildren, JSX } from 'preact';
import { TactileButton, type TactileButtonProps } from './tactile';

const TAG_BASE_CLASS =
  'glass-chosen inline-flex h-[22px] items-center rounded-sm [--radius:var(--radius-control)] px-1.5 text-[10.5px] whitespace-nowrap';
const NODE_BADGE_CLASS = `km-node-badge ${TAG_BASE_CLASS} shrink-0 gap-1`;
const TAB_TRIGGER_CLASS =
  'inline-flex h-full cursor-pointer items-center justify-center gap-1.5 rounded-sm border border-transparent whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground data-[active=true]:text-foreground focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)';

function classes(...values: Array<string | undefined | false>): string {
  return values.filter(Boolean).join(' ');
}

export interface TagProps
  extends Omit<JSX.HTMLAttributes<HTMLSpanElement>, 'children' | 'class'> {
  children: ComponentChildren;
  class?: string;
}

export function Tag({ children, class: className, ...props }: TagProps) {
  return (
    <span
      {...props}
      data-slot="tag"
      class={classes(TAG_BASE_CLASS, 'text-muted-foreground', className)}
    >
      {children}
    </span>
  );
}

export interface NodeBadgeProps {
  children: ComponentChildren;
  class?: string;
  tone?: string;
  spanProps?: Omit<JSX.HTMLAttributes<HTMLSpanElement>, 'children' | 'class'>;
  buttonProps?: Omit<TactileButtonProps, 'children' | 'class' | 'tactile' | 'nativePulse' | 'tactileRow'>;
}

export function NodeBadge({
  children,
  class: className,
  tone = 'text-muted-foreground',
  spanProps,
  buttonProps,
}: NodeBadgeProps) {
  const classValue = classes(NODE_BADGE_CLASS, tone, className);
  if (buttonProps) {
    return (
      <TactileButton
        {...buttonProps}
        tactile="tap"
        data-slot="tag"
        class={classValue}
      >
        {children}
      </TactileButton>
    );
  }
  return (
    <span {...spanProps} data-slot="tag" class={classValue}>
      {children}
    </span>
  );
}

export interface SegmentedTabOption<Value extends string> {
  value: Value;
  label: ComponentChildren;
  icon?: ComponentChildren;
  disabled?: boolean;
}

export interface SegmentedTabsProps<Value extends string> {
  id?: string;
  role?: 'group' | 'tablist';
  ariaLabel?: string;
  ariaLabelledBy?: string;
  class?: string;
  triggerClass?: string;
  optionAttribute?: `data-${string}`;
  options: readonly SegmentedTabOption<Value>[];
  selected?: Value;
  titleTabs?: boolean;
  fullWidth?: boolean;
  onSelect?: (value: Value) => void;
}

export function SegmentedTabs<Value extends string>({
  id,
  role = 'group',
  ariaLabel,
  ariaLabelledBy,
  class: className = 'inline-flex h-8',
  triggerClass,
  optionAttribute,
  options,
  selected,
  titleTabs = false,
  fullWidth = false,
  onSelect,
}: SegmentedTabsProps<Value>) {
  const hasSelection = selected !== undefined;
  const textClass = titleTabs
    ? 'text-[13px] font-semibold tracking-[-0.01em]'
    : 'text-xs font-medium';
  const itemClass = classes(
    TAB_TRIGGER_CLASS,
    textClass,
    fullWidth ? 'flex-1 px-2' : 'px-2.5',
    triggerClass,
  );

  return (
    <div
      id={id}
      data-slot="tabs-list"
      data-variant="default"
      role={role}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      class={classes(className, 'items-center gap-0.5 rounded-lg bg-muted p-[3px]')}
    >
      {options.map((option) => {
        const active = hasSelection && option.value === selected;
        const optionData = optionAttribute ? { [optionAttribute]: option.value } : {};
        return (
          <button
            {...optionData}
            key={option.value}
            type="button"
            role={role === 'tablist' ? 'tab' : undefined}
            data-slot="tabs-trigger"
            data-active={hasSelection ? String(active) : undefined}
            aria-selected={role === 'tablist' && hasSelection ? active : undefined}
            aria-pressed={role === 'group' && hasSelection ? active : undefined}
            disabled={option.disabled}
            class={itemClass}
            onClick={() => onSelect?.(option.value)}
          >
            {option.icon}
            <span>{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export interface DetailWellCardProps {
  title: ComponentChildren;
  icon?: ComponentChildren;
  meta?: ComponentChildren;
  children: ComponentChildren;
  class?: string;
  bodyClass?: string;
}

export function DetailWellCard({
  title,
  icon,
  meta,
  children,
  class: className,
  bodyClass,
}: DetailWellCardProps) {
  return (
    <div
      class={classes(
        'sg-spec-shell bg-card flex flex-col overflow-hidden rounded-lg',
        className,
      )}
    >
      <div class="sg-detail-header px-4 pt-3.5 pb-2.5">
        <h2 class="sg-detail-title h-8">
          {icon}
          <span>{title}</span>
        </h2>
        {meta}
      </div>
      <div class="flex flex-1 flex-col px-1.5 pb-1.5">
        <div class={classes('sg-spec-body', bodyClass)}>{children}</div>
      </div>
    </div>
  );
}

export interface GlassSwitchProps
  extends Omit<
    TactileButtonProps,
    'aria-checked' | 'children' | 'class' | 'data-checked' | 'role' | 'tactile' | 'nativePulse' | 'type'
  > {
  checked: boolean;
  class?: string;
  onCheckedChange?: (checked: boolean) => void;
}

export function GlassSwitch({
  checked,
  class: className,
  disabled,
  onClick,
  onCheckedChange,
  ...props
}: GlassSwitchProps) {
  const handleClick: JSX.MouseEventHandler<HTMLButtonElement> = (event) => {
    onClick?.(event);
    if (!event.defaultPrevented && !disabled) onCheckedChange?.(!checked);
  };

  return (
    <TactileButton
      {...props}
      type="button"
      role="switch"
      tactile="tap"
      disabled={disabled}
      data-slot="switch"
      data-checked={checked ? '' : undefined}
      aria-checked={checked ? 'true' : 'false'}
      class={classes(
        'shrink-0 bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)',
        className,
      )}
      onClick={handleClick}
    >
      <span data-slot="switch-thumb" />
    </TactileButton>
  );
}
