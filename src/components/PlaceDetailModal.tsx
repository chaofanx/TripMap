import { GlassOption, GlassSelect } from '@/components/glass/select';
import { Button } from '@/components/glass/button';
import { toast } from 'sonner';
import { Modal } from '@/components/glass/dialog';
import { ImagePreview } from '@/components/ImagePreview';
import type React from 'react';
import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Clock,
  ExternalLink,
  ImagePlus,
  MapPin,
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
            toast.error(err instanceof Error ? err.message : '图片上传失败');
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
      toast.error(err instanceof Error ? err.message : '图片上传失败');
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
      title="地点详情"
      onDismiss={onClose} onPaste={handlePaste}
      overlayClassName="z-[2000] flex items-center justify-center bg-slate-900/22 p-4"
      className="rounded-3xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]"
    >
        <div className="flex items-center justify-between px-6 py-4 bg-white/35 border-b border-slate-900/[0.08] shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-white/65 border border-white/80 text-[#4A6FA5] flex items-center justify-center">
              <CategoryIcon category={draft.category} className="w-4 h-4" />
            </span>
            <h2 className="text-base font-bold text-slate-900">
              {isNew ? '添加地图标点详情' : '编辑地点攻略卡片'}
            </h2>
          </div>
          <button
            aria-label="关闭"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-white/60 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto flex-1">
          {/* Name & Category & Priority */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-6">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                地点名称
              </label>
              <input
                type="text"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder="例如：开元寺 / 西街民宿"
                className="w-full px-3 py-2 text-sm font-semibold border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                分类图标
              </label>
              <GlassSelect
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
                className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-xl bg-white"
              >
                {Object.entries(CATEGORY_META).map(([k, v]) => (
                  <GlassOption key={k} value={k}>
                    {v.emoji} {v.label}
                  </GlassOption>
                ))}
              </GlassSelect>
            </div>

            <div className="sm:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                想去程度
              </label>
              <GlassSelect
                value={draft.priority}
                onValueChange={(nextValue) =>
                  setDraft({ ...draft, priority: nextValue as PlacePriority })
                }
                className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-xl bg-white"
              >
                <GlassOption value="confirmed">⭐ 必去 / 已定</GlassOption>
                <GlassOption value="candidate">🤔 备选待定</GlassOption>
              </GlassSelect>
            </div>
          </div>

          {/* Address */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5 text-slate-400" /> 详细地址
            </label>
            <input
              type="text"
              value={draft.address}
              onChange={(e) => setDraft({ ...draft, address: e.target.value })}
              placeholder="地址说明或地铁出口提示"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl text-slate-700"
            />
          </div>

          {/* Hotel Radius Circles if category === hotel */}
          {draft.category === 'hotel' && (
            <div className="bg-violet-50 border border-violet-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-violet-900">
                <span className="font-bold">🎯 酒店距离参考圈：</span>
                在地图上以此酒店为中心画同心圆，直观对比离哪片景点最近
              </div>
              <div className="flex gap-1.5">
                {[1, 3, 5].map((km) => {
                  const active = (draft.radiusCircles || []).includes(km);
                  return (
                    <button
                      key={km}
                      type="button"
                      onClick={() => toggleRadius(km)}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                        active
                          ? 'bg-violet-600 text-white border-violet-600'
                          : 'bg-white text-violet-700 border-violet-300 hover:bg-violet-100'
                      }`}
                    >
                      {km} km 圈
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Visit Duration & Cost & Opening Hours */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {draft.category !== 'hotel' && (
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-slate-400" /> 建议游玩/停留时长（计入每日防特种兵统计）
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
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
                    className="w-20 px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg font-medium"
                  />
                  <span className="text-xs text-slate-500 mr-1">分钟</span>
                  {DURATION_PRESETS.map((p) => (
                    <button
                      key={p.mins}
                      type="button"
                      onClick={() => setDraft({ ...draft, visitMinutes: p.mins })}
                      className={`px-2 py-1 text-xs rounded-md border transition cursor-pointer ${
                        draft.visitMinutes === p.mins
                          ? 'bg-orange-100 border-orange-400 text-orange-800 font-semibold'
                          : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className={draft.category === 'hotel' ? 'sm:col-span-1' : ''}>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {meta.costLabel}
              </label>
              <input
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
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className={draft.category === 'hotel' ? 'sm:col-span-2' : 'sm:col-span-3'}>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                营业 / 开放时间
              </label>
              <input
                type="text"
                value={draft.openingHours}
                onChange={(e) => setDraft({ ...draft, openingHours: e.target.value })}
                placeholder="例如：08:30 - 17:30（周一闭馆，16:30停止入场）"
                className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Reservation Reminder */}
          <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3 space-y-2">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.bookingRequired}
                onChange={(e) =>
                  setDraft({ ...draft, bookingRequired: e.target.checked })
                }
                className="w-4 h-4 accent-orange-600 rounded"
              />
              <span className="text-xs font-bold text-amber-900 flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5 text-orange-600" />
                需要提前预约抢票 / 预订提醒（会在行程单顶部高亮汇总！）
              </span>
            </label>
            <input
              type="text"
              value={draft.bookingNote}
              onChange={(e) => setDraft({ ...draft, bookingNote: e.target.value })}
              placeholder="预约渠道与放票时间，如：提前7天晚20:00在官方公众号抢票"
              className="w-full px-3 py-1.5 text-xs bg-white border border-amber-200 rounded-lg"
            />
          </div>

          {/* Xiaohongshu Notes & Link */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              小红书攻略笔记 & 避坑贴士
            </label>
            <textarea
              rows={3}
              value={draft.notes}
              onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              placeholder="粘贴小红书看到的最佳机位、必点菜、哪号门进不绕路、避雷提醒..."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl leading-relaxed"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              小红书原帖链接（选填）
            </label>
            <div className="flex gap-2">
              <input
                type="url"
                value={draft.sourceUrl}
                onChange={(e) => setDraft({ ...draft, sourceUrl: e.target.value })}
                placeholder="https://www.xiaohongshu.com/explore/..."
                className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
              {draft.sourceUrl && (
                <a
                  href={draft.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 text-xs bg-rose-50 text-rose-600 rounded-lg border border-rose-200 inline-flex items-center gap-1 hover:bg-rose-100"
                >
                  打开原帖 <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          </div>

          {/* Guide Screenshots (Paste or Upload) */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-700">
                攻略截图 / 机位参考图（可直接在此弹窗按 Ctrl+V 粘贴截图！）
              </label>
              <label className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs rounded-lg inline-flex items-center gap-1 cursor-pointer transition">
                <ImagePlus className="w-3.5 h-3.5" />
                {uploading ? '上传中...' : '上传图片'}
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
            </div>

            {draft.images.length > 0 ? (
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5 mt-2">
                {draft.images.map((img, i) => (
                  <div
                    key={i}
                    className="relative group aspect-square rounded-xl overflow-hidden border border-slate-200 bg-slate-100"
                  >
                    <img
                      src={img}
                      alt="攻略参考图"
                      onClick={() => setPreviewImg(img)}
                      className="w-full h-full object-cover cursor-zoom-in"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          images: draft.images.filter((_, idx) => idx !== i),
                        })
                      }
                      className="absolute top-1 right-1 p-1 rounded-full bg-black/60 text-white opacity-0 group-hover:opacity-100 transition cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="border border-dashed border-slate-300 rounded-xl p-3 text-center text-xs text-slate-400">
                暂无附图 · 看到小红书好机位截图可直接 Ctrl+V 粘贴进来保存
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between px-6 py-4 bg-slate-50 border-t border-slate-200 shrink-0">
          {!isNew && onDelete ? (
            <button
              type="button"
              onClick={() => {
                onDelete(draft.id);
                onClose();
              }}
              className="px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 rounded-xl flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" /> 删除该地点
            </button>
          ) : (
            <div />
          )}

          <div className="flex gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm text-slate-700 hover:bg-white/70 rounded-xl cursor-pointer transition"
            >
              取消
            </button>
            <Button variant="default" size="custom"
              type="button"
              disabled={!draft.name.trim()}
              onClick={() => {
                onSave(draft);
                onClose();
              }}
              className="px-5 py-2 text-sm font-semibold cursor-pointer disabled:opacity-40"
            >
              保存地点卡片
            </Button>
          </div>
        </div>
      {previewImg && <ImagePreview src={previewImg} onDismiss={() => setPreviewImg(null)} />}
    </Modal>
  );
};
