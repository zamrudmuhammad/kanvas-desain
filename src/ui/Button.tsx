import { forwardRef, type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode } from "react";
import { Icon, type IconName } from "../icons";

export type ButtonSize = "xs" | "sm" | "md" | "lg" | "xl";
export type ButtonVariant = "ghost" | "secondary" | "subtle" | "primary" | "danger" | "tab";

/** Icon size per button size; matches --icon-* in tokens.css. */
export const BUTTON_ICON: Record<ButtonSize, number> = { xs: 12, sm: 12, md: 14, lg: 14, xl: 16 };

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  size?: ButtonSize;
  variant?: ButtonVariant;
  /** Rounded ends; for chips, filters and status pills, not for regular actions. */
  pill?: boolean;
  /** Leading icon, drawn at the size's icon size. */
  icon?: IconName;
  children?: ReactNode;
}

/** The app's one button. Size and look come from tokens (src/ui/tokens.css), never from px in a class. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { size = "md", variant = "ghost", pill = false, icon, className, type = "button", children, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={className ? `ui-btn ${className}` : "ui-btn"}
      data-size={size}
      data-variant={variant}
      data-shape={pill ? "pill" : undefined}
      {...rest}
    >
      {icon && <Icon name={icon} size={BUTTON_ICON[size]} />}
      {children}
    </button>
  );
});

interface IconButtonProps extends Omit<ButtonProps, "icon" | "children"> {
  icon: IconName;
  /** Required: an icon alone has no text for screen readers. */
  "aria-label": string;
}

/** Square button holding only an icon; as wide as it is tall. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(props, ref) {
  return <Button ref={ref} {...props} data-icon-only="" />;
});

interface SegmentedProps extends HTMLAttributes<HTMLDivElement> {
  /** Height of the track; the buttons inside fill it minus the inset. */
  size?: "md" | "lg" | "xl";
}

/** Track for a group of tab or ghost buttons (zoom, view switch). */
export function Segmented({ size = "lg", className, children, ...rest }: SegmentedProps) {
  return (
    <div className={className ? `ui-seg ${className}` : "ui-seg"} data-size={size} {...rest}>
      {children}
    </div>
  );
}
