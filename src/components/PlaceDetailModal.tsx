'use client';

import { Button, Checkbox, Input, TextArea, toast } from '@heroui/react';
import { Option, TripSelect } from '@/components/ui/Select';
import { ConfirmAction } from '@/components/ui/ConfirmAction';
import { Modal } from '@/components/ui/Modal';
import { ImagePreview } from '@/components/ImagePreview';
import type React from 'react';
import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Clock,
  ExternalLink,
  ImagePlus,
  MapPin,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import type { PlaceCategory, PlaceItem, PlacePriority } from '../types/trip';
import { CATEGORY_META } from '../constants/ui';
import { uploadGuideImage } from '../services/mapService';
import { CategoryIcon } from '@/components/icons/TripIcons';

interface PlaceDetailModalProps {
  place: PlaceItem | null;
  isOpen: boolean;
  isNew?: boolean;
  onClose: () => void;
  onSave: (updated: PlaceItem) => void;
  onDelete?: (placeId: string) => void;
}

const DURATION_PRESETS = [
  { label: '30分钟', mins: 30 },
  { label: '1小时', mins: 60 },
  { label: '1.5小时', mins: 90 },
  { label: '2小时', mins: 120 },
  { label: '3小时', mins: 180 },
  { label: '半天(4h)', mins: 240 },
];

export const PlaceDetailModal: React.FC<PlaceDetailModalProps> = ({
  place,
  isOpen,
  isNew,
  onClose,
  onSave,
  onDelete,
}) => {
  const [draft, setDraft] = useState<PlaceItem | null>(place);
  const [uploading, setUploading] = useState(false);
  const [previewImg, setPreviewImg] = useState<string | null>(null);

  useEffect(() => {
    setDraft(place ? { ...place } : null);
  }, [place]);

  if (!isOpen || !draft) return null;

  const meta = CATEGORY_META[draft.category];

  const handlePaste = async (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          setUploading(true);
          try {
            const url = await uploadGuideImage(file);
            setDraft((prev) =>
              prev ? { ...prev, images: [...prev.images, url] } : prev
            );
          } catch (err) {
            toast.danger(err instanceof Error ? err.message : '图片上传失败');
          } finally {
            setUploading(false);
          }
        }
      }
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const urls: string[] = [];
      for (const file of Array.from(files)) {
        const url = await uploadGuideImage(file);
        urls.push(url);
      }
      setDraft((prev) =>
        prev ? { ...prev, images: [...prev.images, ...urls] } : prev
      );
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '图片上传失败');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const toggleRadius = (km: number) => {
    const cur = draft.radiusCircles || [];
    const next = cur.includes(km) ? cur.filter((x) => x !== km) : [...cur, km].sort();
    setDraft({ ...draft, radiusCircles: next });
  };

  return (
    <Modal
      title={isNew ? '添加地图标点详情' : '编辑地点攻略卡片'}
      onDismiss={onClose} onPaste={handlePaste}
      className="w-full max-w-2xl"
    >
      <Modal.Header
        icon={
          <span className="w-8 h-8 rounded-xl bg-surface-secondary text-accent flex items-center justify-center">
            <CategoryIcon category={draft.category} className="w-4 h-4" />
          </span>
        }
        title={isNew ? '添加地图标点详情' : '编辑地点攻略卡片'}
        onClose={onClose}
      />

      <Modal.Body className="p-5 sm:p-6 space-y-4">
          {/* Name & Category & Priority */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-6">
              <label className="block text-xs font-semibold text-ink-secondary mb-1">
                地点名称
              </label>
              <Input
                type="text"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder="例如：开元寺 / 西街民宿"
                className="w-full px-3 text-sm font-semibold"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-xs font-semibold text-ink-secondary mb-1">
                分类图标
              </label>
              <TripSelect aria-label="地点类别"
                value={draft.category}
                onValueChange={(nextValue) => {
                  const nextCat = nextValue as PlaceCategory;
                  setDraft({
                    ...draft,
                    category: nextCat,
                    visitMinutes:
                      nextCat === 'hotel'
                        ? 0
                        : draft.visitMinutes || CATEGORY_META[nextCat].defaultMinutes,
                  });
                }}
                className="w-full px-2.5 text-sm"
              >
                {Object.entries(CATEGORY_META).map(([k, v]) => (
                  <Option key={k} value={k}>
                    {v.label}
                  </Option>
                ))}
              </TripSelect>
            </div>

            <div className="sm:col-span-3">
              <label className="block text-xs font-semibold text-ink-secondary mb-1">
                想去程度
              </label>
              <TripSelect aria-label="地点优先级"
                value={draft.priority}
                onValueChange={(nextValue) =>
                  setDraft({ ...draft, priority: nextValue as PlacePriority })
                }
                className="w-full px-2.5 text-sm"
              >
                <Option value="confirmed">必去 / 已定</Option>
                <Option value="candidate">备选待定</Option>
              </TripSelect>
            </div>
          </div>

          {/* Address */}
          <div>
            <label className="block text-xs font-semibold text-ink-secondary mb-1 flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5 text-subtle" /> 详细地址
            </label>
            <Input
              type="text"
              value={draft.address}
              onChange={(e) => setDraft({ ...draft, address: e.target.value })}
              placeholder="地址说明或地铁出口提示"
              className="w-full px-3 text-xs"
            />
          </div>

          {/* Hotel Radius Circles if category === hotel */}
          {draft.category === 'hotel' && (
            <div className="bg-surface-secondary rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-ink-secondary">
                <span className="font-semibold text-foreground inline-flex items-center gap-1 align-middle">
                  <Target className="w-3.5 h-3.5 text-violet-600" />
                  酒店距离参考圈：
                </span>
                在地图上以此酒店为中心画同心圆，直观对比离哪片景点最近
              </div>
              <div className="flex gap-1.5">
                {[1, 3, 5].map((km) => {
                  const active = (draft.radiusCircles || []).includes(km);
                  return (
                    <Button variant="ghost" size="sm"
                      key={km}
                      type="button"
                      onPress={() => toggleRadius(km)}
                      className={`px-3 py-1 rounded-full text-xs font-semibold border transition cursor-pointer ${
                        active
                          ? 'bg-foreground text-background border-foreground'
                          : 'bg-surface text-ink-secondary border-[#e2e5eb] hover:bg-surface-secondary'
                      }`}
                    >
                      {km} km 圈
                    </Button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Visit Duration & Cost & Opening Hours */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {draft.category !== 'hotel' && (
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-ink-secondary mb-1 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-subtle" /> 建议游玩/停留时长（计入每日防特种兵统计）
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Input
                    type="number"
                    min={0}
                    step={10}
                    value={draft.visitMinutes}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        visitMinutes: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="w-20 px-2.5 text-sm font-medium"
                  />
                  <span className="text-xs text-muted mr-1">分钟</span>
                  {DURATION_PRESETS.map((p) => (
                    <Button variant="ghost" size="sm"
                      key={p.mins}
                      type="button"
                      onPress={() => setDraft({ ...draft, visitMinutes: p.mins })}
                      className={`px-2 py-1 text-xs rounded-full border transition cursor-pointer ${
                        draft.visitMinutes === p.mins
                          ? 'bg-foreground border-foreground text-white font-semibold'
                          : 'bg-surface-secondary border-hairline text-muted hover:bg-surface-tertiary'
                      }`}
                    >
                      {p.label}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            <div className={draft.category === 'hotel' ? 'sm:col-span-1' : ''}>
              <label className="block text-xs font-semibold text-ink-secondary mb-1">
                {meta.costLabel}
              </label>
              <Input
                type="number"
                min={0}
                value={draft.cost || ''}
                placeholder="0"
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    cost: Math.max(0, Number(e.target.value) || 0),
                  })
                }
                className="w-full px-3 text-sm"
              />
            </div>

            <div className={draft.category === 'hotel' ? 'sm:col-span-2' : 'sm:col-span-3'}>
              <label className="block text-xs font-semibold text-ink-secondary mb-1">
                营业 / 开放时间
              </label>
              <Input
                type="text"
                value={draft.openingHours}
                onChange={(e) => setDraft({ ...draft, openingHours: e.target.value })}
                placeholder="例如：08:30 - 17:30（周一闭馆，16:30停止入场）"
                className="w-full px-3 text-xs"
              />
            </div>
          </div>

          {/* Reservation Reminder */}
          <div className="bg-warning-soft rounded-xl p-3 space-y-2">
            <Checkbox className="flex items-center gap-2 cursor-pointer"
              isSelected={draft.bookingRequired}
              onChange={selected =>
                setDraft({ ...draft, bookingRequired: selected })
              }
            >
              <Checkbox.Content>
                <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                <span className="text-xs font-semibold text-warning-soft-foreground flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
                需要提前预约抢票 / 预订提醒（会在行程单顶部高亮汇总！）
              </span>
              </Checkbox.Content>
            </Checkbox>
            <Input
              type="text"
              value={draft.bookingNote}
              onChange={(e) => setDraft({ ...draft, bookingNote: e.target.value })}
              placeholder="预约渠道与放票时间，如：提前7天晚20:00在官方公众号抢票"
              className="w-full px-3 text-xs"
            />
          </div>

          {/* Xiaohongshu Notes & Link */}
          <div>
            <label className="block text-xs font-semibold text-ink-secondary mb-1">
              小红书攻略笔记 & 避坑贴士
            </label>
            <TextArea
              rows={3}
              value={draft.notes}
              onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              placeholder="粘贴小红书看到的最佳机位、必点菜、哪号门进不绕路、避雷提醒..."
              className="w-full px-3 text-xs leading-relaxed"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-ink-secondary mb-1">
              小红书原帖链接（选填）
            </label>
            <div className="flex gap-2">
              <Input
                type="url"
                value={draft.sourceUrl}
                onChange={(e) => setDraft({ ...draft, sourceUrl: e.target.value })}
                placeholder="https://www.xiaohongshu.com/explore/..."
                className="flex-1 px-3 text-xs"
              />
              {draft.sourceUrl && (
                <a
                  href={draft.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 text-xs bg-surface text-ink-secondary rounded-lg border border-[#e2e5eb] inline-flex items-center gap-1 hover:bg-surface-secondary"
                >
                  打开原帖 <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          </div>

          {/* Guide Screenshots (Paste or Upload) */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-ink-secondary">
                攻略截图 / 机位参考图（可直接在此弹窗按 Ctrl+V 粘贴截图！）
              </label>
              <label
                aria-disabled={uploading || undefined}
                className={`button button--secondary button--sm shrink-0 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${
                  uploading ? 'pointer-events-none opacity-60' : ''
                }`}
              >
                <ImagePlus size={15} />
                {uploading ? '上传中...' : '上传图片'}
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={uploading}
                  onChange={handleFileChange}
                  className="sr-only"
                />
              </label>
            </div>

            {draft.images.length > 0 ? (
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5 mt-2">
                {draft.images.map((img, i) => (
                  <div
                    key={i}
                    className="relative group aspect-square rounded-xl overflow-hidden border border-hairline bg-surface-tertiary"
                  >
                    <img
                      src={img}
                      alt="攻略参考图"
                      onClick={() => setPreviewImg(img)}
                      className="w-full h-full object-cover cursor-zoom-in"
                    />
                    <Button variant="ghost" isIconOnly size="sm"
                      type="button"
                      onPress={() =>
                        setDraft({
                          ...draft,
                          images: draft.images.filter((_, idx) => idx !== i),
                        })
                      }
                      className="absolute top-1 right-1 p-1 bg-black/60 text-white opacity-0 group-hover:opacity-100 min-w-0"
                    >
                      <X className="w-3 h-3" />
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="border border-dashed border-separator rounded-xl p-3 text-center text-xs text-subtle">
                暂无附图 · 看到小红书好机位截图可直接 Ctrl+V 粘贴进来保存
              </div>
            )}
          </div>
      </Modal.Body>

      <Modal.Footer className="flex items-center justify-between">
        {!isNew && onDelete ? (
          <ConfirmAction
            title="删除地点"
            description={`确定删除「${draft.name || '该地点'}」？若已排入行程，将同时从对应日期中移除。`}
            action="删除地点"
            onConfirm={() => {
              onDelete(draft.id);
              onClose();
            }}
          >
            <Button variant="danger-soft" size="sm"
              type="button"
              className="px-3 py-2 text-xs font-medium flex items-center gap-1 min-w-0"
            >
              <Trash2 className="w-4 h-4" /> 删除该地点
            </Button>
          </ConfirmAction>
        ) : (
          <div />
        )}

        <div className="flex gap-2.5">
          <Button variant="ghost" size="sm"
            type="button"
            onPress={onClose}
            className="px-4 py-2 text-sm text-ink-secondary hover:bg-surface-secondary min-w-0"
          >
            取消
          </Button>
          <Button variant="primary" size="sm"
            type="button"
            isDisabled={!draft.name.trim()}
            onPress={() => {
              onSave(draft);
              onClose();
            }}
            className="text-sm"
          >
            保存地点卡片
          </Button>
        </div>
      </Modal.Footer>
      {previewImg && <ImagePreview src={previewImg} onDismiss={() => setPreviewImg(null)} />}
    </Modal>
  );
};
