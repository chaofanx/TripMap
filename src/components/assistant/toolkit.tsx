import { defineToolkit } from '@assistant-ui/react';
import type { RefObject } from 'react';
import { SECTION_LABELS } from '@/services/assistantContext';
import {
  askUserArgs, checklistArgs, DAY_PLAN_RULES, DEFAULT_REPLAN_NOTE, type DayContextArgs, type DayPlanArgs,
  type DayPlanProposal, dayContextArgs, dayContextFor, dayPlanArgs, describeDayPlan, findDay, importArgs,
  type NavigateArgs, navigateArgs, proposeChecklist, proposeDayPlan, proposeImport,
} from '@/services/assistantTools';
import type { AssistantBridge } from './bridge';
import { ChecklistCard } from './ChecklistCard';
import { DayPlanCard } from './DayPlanCard';
import { ImportCard } from './ImportCard';
import { QuestionsCard } from './QuestionsCard';
import { createSearchTools } from './SearchTools';

const text = (value: string) => [{ type: 'text' as const, text: value }];

/** Tools run in the browser against the live trip; writes only happen from the preview cards. */
export function createAssistantToolkit(bridge: RefObject<AssistantBridge>, searchEnabled: boolean) {
  return defineToolkit({
    ...(searchEnabled ? createSearchTools(bridge) : {}),
    navigate_to: {
      type: 'frontend',
      description: '切换到行程的某个页面，可同时选中某一天。',
      parameters: navigateArgs,
      execute: async ({ section, dayNumber }: NavigateArgs) => {
        const dayId = dayNumber ? findDay(bridge.current.trip, dayNumber).id : undefined;
        bridge.current.navigate(section, dayId);
        return { opened: SECTION_LABELS[section] };
      },
      renderText: {
        running: '正在切换页面…',
        complete: ({ args }: { args: NavigateArgs }) =>
          `已打开${SECTION_LABELS[args.section] ?? '页面'}${args.dayNumber ? ` · Day ${args.dayNumber}` : ''}`,
      },
    },
    get_day_context: {
      type: 'frontend',
      description: '读取某一天的详细上下文：已有站点（stopId、时段、是否锁定或已到达）、相邻交通、候选池、航班与酒店约束。规划前必须先调用。',
      parameters: dayContextArgs,
      execute: async ({ dayNumber, replan }: DayContextArgs) =>
        dayContextFor(bridge.current.trip, findDay(bridge.current.trip, dayNumber), replan ? DEFAULT_REPLAN_NOTE : undefined),
      renderText: {
        running: ({ args }: { args: Partial<DayContextArgs> }) => `正在读取 Day ${args.dayNumber ?? ''} 的安排…`,
        complete: ({ args }: { args: DayContextArgs }) => `已读取 Day ${args.dayNumber} 的安排`,
      },
    },
    ask_user: {
      type: 'human',
      description: '向用户提几个会明显影响结果的问题并等待回答。每题给 2-4 个简短选项。',
      parameters: askUserArgs,
      render: QuestionsCard,
    },
    propose_day_plan: {
      type: 'frontend',
      description: DAY_PLAN_RULES,
      parameters: dayPlanArgs,
      execute: async (args: DayPlanArgs) => proposeDayPlan(bridge.current.trip, bridge.current.config, args),
      toModelOutput: ({ output }: { output: DayPlanProposal }) => text(describeDayPlan(output)),
      render: DayPlanCard,
    },
    propose_import: {
      type: 'frontend',
      description: '从用户粘贴的攻略、短信、订单或截图里提取地点、交通和预订，展示给用户核对后导入。只提取有依据的值，未知字段省略，不要编造时刻、订单号或价格；日期 YYYY-MM-DD，时间 HH:mm，金额为人民币数字；合并重复条目。',
      parameters: importArgs,
      execute: async args => proposeImport(args),
      toModelOutput: ({ output }) => text(
        `已展示识别结果：${output.places.length} 个地点、${output.transports.length} 段交通、${output.bookings.length} 条预订。用户核对坐标后才会导入。`
      ),
      render: ImportCard,
    },
    propose_checklist: {
      type: 'frontend',
      description: '生成行前待办和打包清单预览，用户勾选后追加到旅行清单。',
      parameters: checklistArgs,
      execute: async args => proposeChecklist(bridge.current.trip, args),
      toModelOutput: ({ output }) => text(`已展示清单预览，去重后可追加 ${output.newItems} 条，等待用户确认。`),
      render: ChecklistCard,
    },
  });
}
