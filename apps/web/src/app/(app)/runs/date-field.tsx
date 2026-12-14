"use client";

import { useState } from "react";
import { CalendarIcon } from "lucide-react";
import { zhCN } from "react-day-picker/locale";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n: number) => String(n).padStart(2, "0");

/** 筛选栏的日期字段：触发按钮 + 弹层日历；选中值写进同表单的隐藏域（YYYY-MM-DD），随「筛选」一起提交。 */
export function DateField({ id, name, defaultValue }: { id: string; name: string; defaultValue?: string }) {
  const [value, setValue] = useState(ISO_DAY.test(defaultValue ?? "") ? defaultValue! : "");
  const [open, setOpen] = useState(false);
  // 不带时区的时间串按本地时间解析，日期不会因时区偏到前一天
  const selected = value ? new Date(`${value}T00:00:00`) : undefined;
  const pick = (day: Date) => {
    setValue(`${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`);
    setOpen(false);
  };
  const clear = () => {
    setValue("");
    setOpen(false);
  };

  return (
    <>
      {value ? <Input type="hidden" name={name} value={value} /> : null}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button id={id} type="button" variant="outline" className={cn("w-full justify-start font-normal", !value && "text-muted-foreground")}>
            <CalendarIcon />
            {selected ? `${selected.getFullYear()}/${pad(selected.getMonth() + 1)}/${pad(selected.getDate())}` : "选择日期"}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <Calendar
            mode="single"
            locale={zhCN}
            defaultMonth={selected}
            selected={selected}
            onSelect={(day) => {
              // 再点已选中的那天会得到 undefined：视为没改，清除走下面的按钮
              if (day) pick(day);
            }}
          />
          <div className="flex items-center justify-between border-t p-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => pick(new Date())}>
              今天
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={clear}>
              清除
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </>
  );
}
