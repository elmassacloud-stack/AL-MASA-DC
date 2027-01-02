import React, { useState } from 'react';
import {
  FileCheck2,
  AlertTriangle,
  ShieldAlert,
  Clock,
  TrendingUp
} from 'lucide-react';
import { GlassKpiStage, GlassKpiCard } from '../common/GlassKpiCards';

interface GlassKpiSectionProps {
  reportsReceivedCount: number;
  reportsExpectedCount: number;
  urgentIssuesCount: number;
  openIssuesCount: number;
  totalIssuesCount: number;
  overdueTasksCount: number;
  avgResolutionDays: number;
  onNavigateTab: (tabId: string) => void;
}

export const GlassKpiSection: React.FC<GlassKpiSectionProps> = ({
  reportsReceivedCount,
  reportsExpectedCount,
  urgentIssuesCount,
  openIssuesCount,
  totalIssuesCount,
  overdueTasksCount,
  avgResolutionDays,
  onNavigateTab
}) => {
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);

  const complianceRate = Math.round(
    (reportsReceivedCount / Math.max(1, reportsExpectedCount)) * 100
  );

  return (
    <GlassKpiStage columns={5} ariaLabel="ملخص المؤشرات الرئيسية">
      {/* 1. تقارير اليوم */}
      <GlassKpiCard
        title="تقارير اليوم"
        value={reportsReceivedCount}
        unit={`/ ${reportsExpectedCount}`}
        isFraction
        largeNumber
        darkValueColor="mint"
        darkColorUnit
        note={`${complianceRate}% تم الاستلام`}
        icon={<FileCheck2 className="w-[18px] h-[18px]" />}
        tint="amber"
        isSelected={selectedCardId === 'reports'}
        onClick={() => {
          setSelectedCardId('reports');
          onNavigateTab('reports');
        }}
      />

      {/* 2. مشكلات عاجلة */}
      <GlassKpiCard
        title="مشكلات عاجلة"
        value={urgentIssuesCount}
        unit="بلاغ عاجل"
        largeNumber
        tintedNumber
        darkValueColor="crimson"
        note={urgentIssuesCount > 0 ? 'تتطلب تدخلاً فورياً' : 'الوضع مستقر'}
        icon={<AlertTriangle className="w-[18px] h-[18px]" />}
        tint="red"
        isSelected={selectedCardId === 'urgent-issues'}
        onClick={() => {
          setSelectedCardId('urgent-issues');
          onNavigateTab('issues');
        }}
      />

      {/* 3. إجمالي العوائق */}
      <GlassKpiCard
        title="إجمالي العوائق"
        value={openIssuesCount}
        unit="قيد المتابعة"
        largeNumber
        darkValueColor="lavender"
        note={`${totalIssuesCount} مسجلة إجمالاً`}
        icon={<ShieldAlert className="w-[18px] h-[18px]" />}
        tint="amber"
        calmGrayNote
        isSelected={selectedCardId === 'open-issues'}
        onClick={() => {
          setSelectedCardId('open-issues');
          onNavigateTab('issues');
        }}
      />

      {/* 4. مهام متأخرة */}
      <GlassKpiCard
        title="مهام متأخرة"
        value={overdueTasksCount}
        unit="تجاوزت الموعد"
        largeNumber
        darkValueColor="orange"
        note={overdueTasksCount > 0 ? 'مطلوب حث الموقع' : 'جميع المهام بالموعد'}
        icon={<Clock className="w-[18px] h-[18px]" />}
        tint="pink"
        isSelected={selectedCardId === 'overdue-tasks'}
        onClick={() => {
          setSelectedCardId('overdue-tasks');
          onNavigateTab('tasks');
        }}
      />

      {/* 5. سرعة الحل */}
      <GlassKpiCard
        title="سرعة الحل"
        value={avgResolutionDays}
        unit="يوم"
        largeNumber
        darkValueColor="cyan"
        note="متوسط وقت معالجة العائق"
        icon={<TrendingUp className="w-[18px] h-[18px]" />}
        tint="teal"
        spanTwoTablet
        isSelected={selectedCardId === 'resolution-speed'}
        onClick={() =>
          setSelectedCardId((prev) => (prev === 'resolution-speed' ? null : 'resolution-speed'))
        }
      />
    </GlassKpiStage>
  );
};
