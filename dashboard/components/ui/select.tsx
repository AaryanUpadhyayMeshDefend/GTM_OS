"use client";

import * as React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";

export const Select = SelectPrimitive.Root;
export const SelectGroup = SelectPrimitive.Group;
export const SelectValue = SelectPrimitive.Value;

export const SelectTrigger = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger>
>(({ className, children, ...props }, ref) => (
  <SelectPrimitive.Trigger ref={ref} className={cn("inline-flex h-8.5 min-w-36 items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 text-left text-[12px] text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.02)] outline-none hover:border-slate-300 hover:bg-slate-50/70 focus:ring-2 focus:ring-indigo-500/30 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-zinc-600 dark:hover:bg-zinc-800", className)} {...props}>
    {children}<SelectPrimitive.Icon asChild><ChevronDown className="size-3.5 text-slate-400 dark:text-zinc-500" /></SelectPrimitive.Icon>
  </SelectPrimitive.Trigger>
));
SelectTrigger.displayName = SelectPrimitive.Trigger.displayName;

export const SelectContent = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content>
>(({ className, children, position = "popper", ...props }, ref) => (
  <SelectPrimitive.Portal>
    <SelectPrimitive.Content ref={ref} position={position} className={cn("z-50 max-h-72 min-w-36 overflow-hidden rounded-xl border border-slate-200/90 bg-white text-slate-900 shadow-lg dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-100", className)} {...props}>
      <SelectPrimitive.ScrollUpButton className="flex h-6 items-center justify-center text-slate-500 dark:text-zinc-400"><ChevronUp className="size-3.5" /></SelectPrimitive.ScrollUpButton>
      <SelectPrimitive.Viewport className="p-1">{children}</SelectPrimitive.Viewport>
      <SelectPrimitive.ScrollDownButton className="flex h-6 items-center justify-center text-slate-500 dark:text-zinc-400"><ChevronDown className="size-3.5" /></SelectPrimitive.ScrollDownButton>
    </SelectPrimitive.Content>
  </SelectPrimitive.Portal>
));
SelectContent.displayName = SelectPrimitive.Content.displayName;

export const SelectItem = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item>
>(({ className, children, ...props }, ref) => (
  <SelectPrimitive.Item ref={ref} className={cn("relative flex w-full cursor-default select-none items-center rounded-md py-1.5 pl-2 pr-8 text-[12px] outline-none focus:bg-[#EEF2FF] focus:text-[#4F46E5] data-[disabled]:pointer-events-none data-[disabled]:opacity-50 dark:focus:bg-indigo-500/15 dark:focus:text-indigo-300", className)} {...props}>
    <span className="absolute right-2 flex size-3.5 items-center justify-center"><SelectPrimitive.ItemIndicator><Check className="size-3.5" /></SelectPrimitive.ItemIndicator></span>
    <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
  </SelectPrimitive.Item>
));
SelectItem.displayName = SelectPrimitive.Item.displayName;
