import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium leading-4",
  {
    variants: {
      variant: {
        default: "border-indigo-200/80 bg-[#EEF2FF] text-[#4F46E5]",
        secondary: "border-slate-200 bg-slate-100 text-slate-700",
        outline: "border-slate-200 bg-white text-slate-700",
        success: "border-emerald-200/80 bg-emerald-50 text-emerald-700",
        warning: "border-amber-200/80 bg-amber-50 text-amber-700",
        destructive: "border-rose-200/80 bg-rose-50 text-rose-700",
      },
    },
    defaultVariants: { variant: "secondary" },
  },
);

export type BadgeProps = HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>;

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
