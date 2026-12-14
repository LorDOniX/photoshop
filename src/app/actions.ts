import { adjustmentActions, editAdjustmentLayer } from './adjustments';
import { channelActions } from './channelActions';
import { pathActions } from './pathActions';
import { editBlendingOptions } from './blendingOptions';
import { editFillLayer, fillLayerActions } from './fillLayers';
import { filterActions } from './filters';
import { definePattern, fillWithPattern } from './patternActions';
import { defineBrush, newBrushPreset } from './brushActions';
import type { Action } from '../core/actions';
import type { Editor, ViewOptions } from '../core/Editor';
import { createBlankDocument } from '../core/ImageDocument';
import { mergeDownTarget, visibleLayers } from '../core/merge';
import { PSD_EXTENSION, savePsd } from '../io/psd';
import { savePreferences } from './preferences';
import { editLayerStyle } from './layerStyle';
import { EFFECT_KINDS, EFFECT_NAMES, hasActiveEffects } from '../core/effects';

const MB = 1024 * 1024;
import type { StrokePosition } from '../core/paint/stroke';
import { LAYER_COLORS } from '../core/Layer';
import { duplicateDocument } from '../core/snapshot';
import { flattenDocument } from '../render/composite';
import { APP_VERSION } from './version';
import { DEFAULT_TIP } from '../core/paint/brushTip';
import type { SelectionMask } from '../core/selection/SelectionMask';
import { exportImage, exportLayers, exportSlices, zipFiles, type ExportFormat } from '../io/export';
import { baseName, canvasToBlob, downloadBlob, pickFile, pickFiles } from '../io/files';
import { PROJECT_EXTENSION, saveProject } from '../io/project';
import { confirmDialog, promptNumber, showForm, showMessage, showNewDocumentDialog } from '../ui/dialogs';
import type { TextTool } from '../tools/TextTool';
import type { TransformTool } from '../tools/TransformTool';

/** Kopie do systémové schránky (aby šlo vkládat i do jiných aplikací); selhání se ignoruje. */
async function writeSystemClipboard(canvas: HTMLCanvasElement | undefined): Promise<void> {
  if (!canvas || typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) return;
  try {
    const blob = await canvasToBlob(canvas, 'image/png');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  } catch {
    // Bez oprávnění funguje aspoň schránka aplikace.
  }
}

/** Závislosti akcí na zbytku aplikace (vytvářejí se v main.ts). */
export interface AppContext {
  openFile(file: File): Promise<void>;
  placeImage(file: Blob, name: string): Promise<void>;
  fitView(allowUpscale: boolean): void;
  rulers: { visible: boolean };
  showPanel(id: string): void;
  /** Zavře záložku (s dotazem, pokud má neuložené změny). */
  closeDocument(id: string): Promise<void>;
}

/** Funkční akce aplikace (menu + klávesové zkratky). */
export function registerActions(editor: Editor, app: AppContext): void {
  const hasLayer = () => editor.doc.activeLayer !== null;
  const hasSelection = () => editor.doc.selection !== null;
  const hasMask = () => !!editor.doc.activeLayer?.mask;
  /** Aktivní vrstva s pixely (ne skupina). */
  const hasPixelLayer = () => !!editor.doc.activeLayer && !editor.doc.activeLayer.isGroup;
  const transformTool = () => editor.tools.get('transform') as TransformTool | undefined;
  /** Zkosit / Zkreslit / Perspektiva: vrstva s pixely, nebo rozpracovaná transformace (jen přepne režim). */
  const canTransformMode = () => hasPixelLayer() || !!transformTool()?.active;
  let refine = { smooth: 0, feather: 0, shift: 0 };
  let stroke: { width: number; position: StrokePosition; opacity: number } = { width: 3, position: 'center', opacity: 100 };
  /** Poslední volby Obraz → Transformovat → Libovolně…. */
  let rotateAngle = 0;
  let rotateDir: 'cw' | 'ccw' = 'cw';
  let rotateCrop = false;
  /** Poslední volby exportu řezů. */
  let sliceExport: { format: ExportFormat; quality: number; onlyUser: boolean } = { format: 'png', quality: 90, onlyUser: true };
  /** Výběr → Upravit → … (dialog s jedním číslem). */
  const modifyAction = (
    id: string,
    label: string,
    field: string,
    initial: number,
    fn: (mask: SelectionMask, value: number) => SelectionMask,
    historyLabel: string,
  ): Action => {
    let last = initial;
    return {
      id,
      label,
      isEnabled: hasSelection,
      run: async () => {
        const v = await promptNumber(label.replace('…', ''), field, last);
        if (v === null) return;
        last = v;
        editor.modifySelection((m) => fn(m, v), historyLabel);
      },
    };
  };
  const exportAs = async (format: ExportFormat) => {
    const blob = await exportImage(editor.doc, format);
    if (format === 'webp' && blob.type !== 'image/webp') {
      alert('Tento prohlížeč neumí ukládat WEBP. Použijte PNG nebo JPG.');
      return;
    }
    downloadBlob(blob, `${editor.fileName}.${format === 'jpeg' ? 'jpg' : format}`);
  };
  const view = (fn: () => void) => () => {
    fn();
    editor.notifyView();
  };

  editor.actions.register(
    // ---- Soubor ----
    {
      id: 'file.new',
      label: 'Nový…',
      shortcuts: ['Ctrl+Alt+N'],
      run: async () => {
        const opts = await showNewDocumentDialog({ width: editor.doc.width, height: editor.doc.height });
        if (opts) editor.openDocument(createBlankDocument(opts.width, opts.height, opts.background));
      },
    },
    {
      id: 'file.open',
      label: 'Otevřít…',
      shortcuts: ['Ctrl+O'],
      run: async () => {
        // Každý soubor se otevře v nové záložce.
        for (const file of await pickFiles(`image/*,${PROJECT_EXTENSION},${PSD_EXTENSION}`)) await app.openFile(file);
      },
    },
    {
      id: 'file.place',
      label: 'Otevřít a vložit…',
      shortcuts: ['Ctrl+Shift+O'],
      run: async () => {
        const file = await pickFile('image/*');
        if (file) await app.placeImage(file, baseName(file.name));
      },
    },
    {
      id: 'file.save',
      label: `Uložit projekt (${PROJECT_EXTENSION})`,
      shortcuts: ['Ctrl+S'],
      run: async () => {
        const session = editor.session;
        downloadBlob(await saveProject(session.doc), `${session.fileName}${PROJECT_EXTENSION}`);
        editor.markSaved(session);
      },
    },
    {
      id: 'file.savePsd',
      label: 'Uložit jako PSD',
      shortcuts: ['Ctrl+Shift+S'],
      run: async () => {
        const session = editor.session;
        downloadBlob(await savePsd(session.doc), `${session.fileName}${PSD_EXTENSION}`);
        editor.markSaved(session);
      },
    },
    { id: 'file.close', label: 'Zavřít', run: () => app.closeDocument(editor.session.id) },
    { id: 'file.exportPng', label: 'PNG', shortcuts: ['Ctrl+Alt+S'], run: () => exportAs('png') },
    { id: 'file.exportJpeg', label: 'JPG', run: () => exportAs('jpeg') },
    { id: 'file.exportWebp', label: 'WEBP', run: () => exportAs('webp') },
    {
      id: 'file.exportSlices',
      label: 'Řezy (ZIP)…',
      run: async () => {
        const hasUser = editor.doc.slices.length > 0;
        const v = await showForm('Exportovat řezy', [
          {
            kind: 'select',
            key: 'format',
            label: 'Formát',
            value: sliceExport.format,
            options: [
              { value: 'png', label: 'PNG' },
              { value: 'jpeg', label: 'JPG' },
              { value: 'webp', label: 'WEBP' },
            ],
          },
          { kind: 'number', key: 'quality', label: 'Kvalita (JPG, WEBP)', value: sliceExport.quality, min: 1, max: 100, step: 1, unit: '%' },
          { kind: 'checkbox', key: 'onlyUser', label: 'Jen uživatelské řezy (bez automatických)', value: hasUser && sliceExport.onlyUser },
          {
            kind: 'note',
            key: 'n',
            label: hasUser
              ? 'Každý řez se uloží jako samostatný obrázek do jednoho ZIP souboru.'
              : 'Dokument nemá uživatelské řezy – exportuje se celý obraz jako jeden řez.',
          },
        ]);
        if (!v) return;
        const format = (['png', 'jpeg', 'webp'] as const).find((f) => f === v.format) ?? 'png';
        sliceExport = { format, quality: Number(v.quality), onlyUser: !!v.onlyUser };
        const { zip, count } = await exportSlices(editor.doc, format, sliceExport.quality / 100, editor.fileName, sliceExport.onlyUser && hasUser);
        if (!count) {
          alert('Není co exportovat.');
          return;
        }
        downloadBlob(zip, `${editor.fileName}-rezy.zip`);
      },
    },

    // ---- Úpravy ----
    {
      id: 'edit.undo',
      label: 'Krok zpět',
      shortcuts: ['Ctrl+Z'],
      run: () => void editor.history.undo(),
      isEnabled: () => editor.history.canUndo,
    },
    {
      id: 'edit.redo',
      label: 'Krok vpřed',
      shortcuts: ['Ctrl+Shift+Z', 'Ctrl+Y'],
      run: () => void editor.history.redo(),
      isEnabled: () => editor.history.canRedo,
    },
    {
      id: 'edit.cut',
      label: 'Vyjmout',
      shortcuts: ['Ctrl+X'],
      run: () => {
        editor.cutSelection();
        void writeSystemClipboard(editor.clipboard?.canvas);
      },
      isEnabled: hasLayer,
    },
    {
      id: 'edit.copy',
      label: 'Kopírovat',
      shortcuts: ['Ctrl+C'],
      run: () => {
        if (editor.copySelection()) void writeSystemClipboard(editor.clipboard?.canvas);
      },
      isEnabled: hasLayer,
    },
    {
      id: 'edit.copyMerged',
      label: 'Kopírovat sloučené',
      shortcuts: ['Ctrl+Shift+C'],
      run: () => {
        if (editor.copySelection(true)) void writeSystemClipboard(editor.clipboard?.canvas);
      },
    },
    {
      id: 'edit.paste',
      label: 'Vložit',
      shortcutHint: 'Ctrl+V',
      run: () => void editor.pasteClipboard(),
      isEnabled: () => editor.clipboard !== null,
    },
    {
      id: 'edit.clear',
      label: 'Vymazat',
      shortcuts: ['Delete', 'Backspace'],
      run: () => editor.clearSelection(),
      isEnabled: hasLayer,
    },
    {
      id: 'edit.fillFg',
      label: 'Vyplnit barvou popředí',
      shortcuts: ['Alt+Backspace', 'Alt+Delete'],
      run: () => editor.fillSelection(editor.settings.color, 'Vyplnit barvou popředí'),
      isEnabled: hasLayer,
    },
    {
      id: 'edit.fillPattern',
      label: 'Vyplnit vzorkem…',
      run: () => void fillWithPattern(editor),
      isEnabled: hasPixelLayer,
    },
    {
      id: 'edit.definePattern',
      label: 'Definovat vzorek…',
      run: () => void definePattern(editor),
    },
    {
      id: 'edit.defineBrush',
      label: 'Definovat štětec…',
      run: () => void defineBrush(editor),
    },
    {
      id: 'edit.fillBg',
      label: 'Vyplnit barvou pozadí',
      shortcuts: ['Ctrl+Backspace', 'Ctrl+Delete'],
      run: () => editor.fillSelection(editor.settings.secondaryColor, 'Vyplnit barvou pozadí'),
      isEnabled: hasLayer,
    },

    {
      id: 'edit.stroke',
      label: 'Obrys…',
      isEnabled: hasPixelLayer,
      run: async () => {
        const v = await showForm('Obrys', [
          { kind: 'number', key: 'width', label: 'Šířka', value: stroke.width, min: 1, max: 250, step: 1, unit: 'px' },
          {
            kind: 'select',
            key: 'position',
            label: 'Umístění',
            value: stroke.position,
            options: [
              { value: 'inside', label: 'Uvnitř' },
              { value: 'center', label: 'Na střed' },
              { value: 'outside', label: 'Vně' },
            ],
          },
          { kind: 'number', key: 'opacity', label: 'Krytí', value: stroke.opacity, min: 1, max: 100, step: 1, unit: '%' },
          { kind: 'note', key: 'n', label: editor.doc.selection ? 'Obtáhne okraj výběru barvou popředí.' : 'Bez výběru obtáhne okraj obsahu vrstvy barvou popředí.' },
        ]);
        if (!v) return;
        stroke = { width: Math.round(Number(v.width)), position: v.position as StrokePosition, opacity: Number(v.opacity) };
        if (!editor.strokeSelection({ ...stroke, opacity: stroke.opacity / 100, color: editor.settings.color })) alert('Není co obtáhnout.');
      },
    },

    {
      id: 'edit.preferences',
      label: 'Předvolby…',
      shortcuts: ['Ctrl+K'],
      run: async () => {
        const v = await showForm('Předvolby', [
          {
            kind: 'number',
            key: 'historyMb',
            label: 'Paměť pro historii (na dokument)',
            value: Math.round(editor.historyMemoryLimit / MB),
            min: 50,
            max: 16384,
            step: 1,
            unit: 'MB',
          },
          { kind: 'note', key: 'n', label: 'Nad limitem se zahazují nejstarší kroky historie. Větší limit = delší historie, ale víc paměti prohlížeče.' },
          { kind: 'number', key: 'gridSpacing', label: 'Mřížka: čára každých', value: editor.grid.spacing, min: 1, max: 10000, step: 1, unit: 'px' },
          { kind: 'number', key: 'gridSub', label: 'Dílky', value: editor.grid.subdivisions, min: 1, max: 100, step: 1 },
          {
            kind: 'select',
            key: 'gridStyle',
            label: 'Styl',
            value: editor.grid.style,
            options: [
              { value: 'lines', label: 'Čáry' },
              { value: 'dashed', label: 'Čárkovaně' },
              { value: 'dots', label: 'Tečky' },
            ],
          },
          { kind: 'color', key: 'gridColor', label: 'Barva', value: editor.grid.color },
        ]);
        if (!v) return;
        const bytes = Math.max(50, Number(v.historyMb)) * MB;
        editor.setHistoryMemoryLimit(bytes);
        const style = v.gridStyle === 'dashed' || v.gridStyle === 'dots' ? v.gridStyle : 'lines';
        editor.setGrid({ spacing: Number(v.gridSpacing), subdivisions: Number(v.gridSub), style, color: String(v.gridColor) });
        savePreferences({ historyMemoryLimit: bytes, grid: editor.grid });
      },
    },
    {
      id: 'history.snapshot',
      label: 'Nový snímek…',
      run: async () => {
        const v = await showForm('Nový snímek', [
          { kind: 'note', key: 'n', label: 'Snímek uloží úplnou kopii dokumentu – klik na snímek v panelu Historie ho obnoví.' },
          { kind: 'text', key: 'name', label: 'Název', value: `Snímek ${editor.session.snapshots.length + 1}`, required: true },
        ]);
        if (v) editor.createSnapshot(String(v.name));
      },
    },
    {
      id: 'history.clear',
      label: 'Vymazat historii',
      run: () => editor.clearHistory(),
      isEnabled: () => editor.history.entries.length > 0,
    },

    // ---- Obraz ----
    { id: 'image.crop', label: 'Oříznout na výběr', run: () => editor.cropToSelection(), isEnabled: hasSelection },
    {
      id: 'image.size',
      label: 'Velikost obrazu…',
      shortcuts: ['Ctrl+Alt+I'],
      run: async () => {
        const W = editor.doc.width;
        const H = editor.doc.height;
        const v = await showForm(
          'Velikost obrazu',
          [
            { kind: 'number', key: 'width', label: 'Šířka', value: W, min: 1, max: 30000, step: 1, unit: 'px' },
            { kind: 'number', key: 'height', label: 'Výška', value: H, min: 1, max: 30000, step: 1, unit: 'px' },
            { kind: 'number', key: 'percent', label: 'Měřítko', value: 100, min: 1, max: 1000, unit: '%' },
            { kind: 'checkbox', key: 'keep', label: 'Zachovat poměr stran', value: true },
            {
              kind: 'select',
              key: 'resample',
              label: 'Převzorkování',
              value: 'smooth',
              options: [
                { value: 'smooth', label: 'Hladké (bikubické)' },
                { value: 'nearest', label: 'Nejbližší soused (ostré hrany)' },
              ],
            },
            { kind: 'note', key: 'info', label: `Původní velikost: ${W} × ${H} px` },
          ],
          (key, f) => {
            const keep = Boolean(f.get('keep'));
            if (key === 'width' || (key === 'keep' && keep)) {
              const w = Number(f.get('width'));
              f.set('percent', (w / W) * 100);
              if (keep) f.set('height', Math.max(1, Math.round((w * H) / W)));
            } else if (key === 'height') {
              const hh = Number(f.get('height'));
              if (keep) {
                f.set('width', Math.max(1, Math.round((hh * W) / H)));
                f.set('percent', (hh / H) * 100);
              }
            } else if (key === 'percent') {
              const p = Number(f.get('percent')) / 100;
              f.set('width', Math.max(1, Math.round(W * p)));
              f.set('height', Math.max(1, Math.round(H * p)));
            }
          },
        );
        if (v) editor.resizeImage(Math.round(Number(v.width)), Math.round(Number(v.height)), v.resample === 'smooth');
      },
    },
    {
      id: 'image.canvasSize',
      label: 'Velikost plátna…',
      shortcuts: ['Ctrl+Alt+C'],
      run: async () => {
        const W = editor.doc.width;
        const H = editor.doc.height;
        const v = await showForm('Velikost plátna', [
          { kind: 'number', key: 'width', label: 'Šířka', value: W, min: 1, max: 30000, step: 1, unit: 'px' },
          { kind: 'number', key: 'height', label: 'Výška', value: H, min: 1, max: 30000, step: 1, unit: 'px' },
          { kind: 'anchor', key: 'anchor', label: 'Ukotvení', value: 4 },
          {
            kind: 'select',
            key: 'fill',
            label: 'Barva rozšíření',
            value: 'background',
            options: [
              { value: 'background', label: 'Barva pozadí' },
              { value: '#ffffff', label: 'Bílá' },
              { value: '#000000', label: 'Černá' },
              { value: 'transparent', label: 'Průhledná' },
            ],
          },
          { kind: 'note', key: 'info', label: `Původní velikost: ${W} × ${H} px. Rozšíří se jen spodní vrstva pozadí.` },
        ]);
        if (!v) return;
        const fill = v.fill === 'transparent' ? null : v.fill === 'background' ? editor.settings.secondaryColor : String(v.fill);
        editor.resizeCanvas(Math.round(Number(v.width)), Math.round(Number(v.height)), Number(v.anchor), fill);
      },
    },
    { id: 'image.rotateCW', label: 'Otočit o 90° ↻', run: () => editor.rotateDocument(1) },
    { id: 'image.rotateCCW', label: 'Otočit o 90° ↺', run: () => editor.rotateDocument(3) },
    { id: 'image.rotate180', label: 'Otočit o 180°', run: () => editor.rotateDocument(2) },
    {
      id: 'image.rotateArbitrary',
      label: 'Libovolně…',
      run: async () => {
        const v = await showForm('Otočit plátno', [
          { kind: 'number', key: 'angle', label: 'Úhel', value: rotateAngle, min: -360, max: 360, step: 0.01, unit: '°' },
          {
            kind: 'select',
            key: 'dir',
            label: 'Směr',
            value: rotateDir,
            options: [
              { value: 'cw', label: 'Po směru hodinových ručiček ↻' },
              { value: 'ccw', label: 'Proti směru hodinových ručiček ↺' },
            ],
          },
          { kind: 'checkbox', key: 'crop', label: 'Oříznout průhledné rohy (zachová poměr stran)', value: rotateCrop },
        ]);
        if (!v) return;
        rotateAngle = Number(v.angle);
        rotateDir = v.dir === 'ccw' ? 'ccw' : 'cw';
        rotateCrop = !!v.crop;
        const rad = ((rotateDir === 'ccw' ? -rotateAngle : rotateAngle) * Math.PI) / 180;
        editor.rotateDocumentBy(rad, rotateCrop, rotateCrop ? 'Otočit a oříznout' : 'Otočit plátno');
      },
    },
    { id: 'image.flipH', label: 'Převrátit vodorovně', run: () => editor.flipDocument('h') },
    { id: 'image.flipV', label: 'Převrátit svisle', run: () => editor.flipDocument('v') },
    {
      id: 'image.trim',
      label: 'Ořezat…',
      shortcuts: ['Ctrl+.'],
      run: async () => {
        const v = await showForm('Ořezat', [
          {
            kind: 'select',
            key: 'basis',
            label: 'Podle',
            value: 'transparent',
            options: [
              { value: 'transparent', label: 'Průhledných pixelů' },
              { value: 'topLeft', label: 'Barvy levého horního pixelu' },
              { value: 'bottomRight', label: 'Barvy pravého dolního pixelu' },
            ],
          },
        ]);
        if (v && !editor.trim(v.basis as 'transparent' | 'topLeft' | 'bottomRight')) alert('Není co ořezat.');
      },
    },
    { id: 'image.revealAll', label: 'Odkrýt vše', run: () => editor.revealAll() },
    {
      id: 'image.duplicate',
      label: 'Duplikovat…',
      run: async () => {
        const v = await showForm('Duplikovat obraz', [
          { kind: 'text', key: 'name', label: 'Název', value: `${baseName(editor.session.fileName)} kopie`, required: true },
          { kind: 'checkbox', key: 'merged', label: 'Jen sloučené vrstvy', value: false },
        ]);
        if (!v) return;
        editor.activeTool?.deactivate?.();
        editor.openDocument(duplicateDocument(editor.doc, !!v.merged, flattenDocument), String(v.name).trim() || 'kopie');
      },
    },
    {
      id: 'app.about',
      label: 'O aplikaci',
      run: () =>
        showMessage('O aplikaci', [
          `PhotoshopTS ${APP_VERSION}`,
          'Webový editor obrázků v TypeScriptu (Vite, Canvas 2D, Web Workery).',
          'Vrstvy, masky, výběry, štětce, styly vrstvy, úpravy a filtry, text, PSD a vlastní formát projektu .ptsp.',
          'Knihovny: ag-psd (PSD), fflate (ZIP), lucide (ikony).',
          'Online: https://app.makuderovi.cz/photoshop/',
        ]),
    },

    // ---- Transformace ----
    {
      id: 'edit.freeTransform',
      label: 'Volná transformace',
      shortcuts: ['Ctrl+Alt+T'],
      run: () => void transformTool()?.begin(false),
      isEnabled: canTransformMode,
      isChecked: () => transformTool()?.currentMode === 'free',
    },
    {
      id: 'select.transform',
      label: 'Transformovat výběr',
      run: () => void transformTool()?.begin(true),
      isEnabled: hasSelection,
    },
    {
      id: 'edit.transformAgain',
      label: 'Znovu',
      shortcuts: ['Ctrl+Shift+T'],
      run: () => void editor.transformAgain(),
      isEnabled: () => !!editor.lastTransform && (editor.lastTransform.selectionOnly ? hasSelection() : hasPixelLayer()),
    },
    ...(
      [
        ['transform.skew', 'Zkosit', 'skew'],
        ['transform.distort', 'Zkreslit', 'distort'],
        ['transform.perspective', 'Perspektiva', 'perspective'],
        ['transform.warp', 'Deformace', 'warp'],
      ] as const
    ).map(([id, label, mode]) => ({
      id,
      label,
      run: () => void transformTool()?.begin(false, mode),
      isEnabled: canTransformMode,
      isChecked: () => transformTool()?.currentMode === mode,
    })),
    // Otočit / převrátit: v rozpracované transformaci jen změní její stav, jinak hned jako samostatný krok.
    ...(
      [
        ['transform.cw', 'Otočit o 90° ↻', 'cw'],
        ['transform.ccw', 'Otočit o 90° ↺', 'ccw'],
        ['transform.180', 'Otočit o 180°', '180'],
        ['transform.flipH', 'Převrátit vodorovně', 'flipH'],
        ['transform.flipV', 'Převrátit svisle', 'flipV'],
      ] as const
    ).map(([id, label, kind]) => ({
      id,
      label,
      run: () => {
        const tt = transformTool();
        if (tt?.active) tt.quick(kind);
        else editor.transformQuick(kind);
      },
      isEnabled: canTransformMode,
    })),

    // ---- Výběr ----
    { id: 'select.all', label: 'Vše', shortcuts: ['Ctrl+A'], run: () => editor.selectAll() },
    { id: 'select.allLayers', label: 'Všechny vrstvy', shortcuts: ['Ctrl+Alt+A'], run: () => editor.selectAllLayers() },
    { id: 'select.deselect', label: 'Odznačit', shortcuts: ['Ctrl+D'], run: () => editor.deselect(), isEnabled: hasSelection },
    { id: 'select.reselect', label: 'Znovu vybrat', shortcuts: ['Ctrl+Shift+D'], run: () => editor.reselect() },
    { id: 'select.inverse', label: 'Inverze', shortcuts: ['Ctrl+Shift+I'], run: () => editor.invertSelection() },
    modifyAction('select.border', 'Ohraničení…', 'Šířka', 10, (m, v) => m.border(v), 'Ohraničení výběru'),
    modifyAction('select.smooth', 'Vyhladit…', 'Poloměr', 4, (m, v) => m.smooth(v), 'Vyhladit výběr'),
    modifyAction('select.expand', 'Rozšířit…', 'Rozšířit o', 4, (m, v) => m.expand(v), 'Rozšířit výběr'),
    modifyAction('select.contract', 'Zúžit…', 'Zúžit o', 4, (m, v) => m.contract(v), 'Zúžit výběr'),
    { ...modifyAction('select.feather', 'Prolnout…', 'Poloměr prolnutí', 8, (m, v) => m.feather(v), 'Prolnout výběr'), shortcuts: ['Shift+F6'] },
    { id: 'select.grow', label: 'Zvětšit', run: () => editor.growSelection(true), isEnabled: hasSelection },
    { id: 'select.similar', label: 'Podobné', run: () => editor.growSelection(false), isEnabled: hasSelection },
    {
      id: 'select.refineEdge',
      label: 'Upřesnit okraj…',
      shortcuts: ['Ctrl+Alt+R'],
      isEnabled: hasSelection,
      run: async () => {
        const v = await showForm('Upřesnit okraj', [
          { kind: 'number', key: 'smooth', label: 'Vyhladit', value: refine.smooth, min: 0, max: 100, unit: 'px' },
          { kind: 'number', key: 'feather', label: 'Prolnutí', value: refine.feather, min: 0, max: 250, unit: 'px' },
          { kind: 'number', key: 'shift', label: 'Posunout okraj', value: refine.shift, min: -100, max: 100, unit: 'px' },
          { kind: 'note', key: 'n', label: 'Kladný posun okraj rozšíří, záporný zúží.' },
        ]);
        if (!v) return;
        refine = { smooth: Number(v.smooth), feather: Number(v.feather), shift: Math.round(Number(v.shift)) };
        editor.refineEdge(refine);
      },
    },

    // ---- Vrstva ----
    { id: 'layer.new', label: 'Vrstva', shortcuts: ['Alt+Shift+N'], run: () => editor.addLayer() },
    {
      id: 'layer.duplicate',
      label: 'Duplikovat vrstvu',
      run: () => editor.duplicateActiveLayer(),
      isEnabled: hasLayer,
    },
    {
      id: 'layer.viaCopy',
      label: 'Vrstva kopírováním',
      shortcuts: ['Ctrl+J'],
      run: () => editor.layerViaCopy(),
      isEnabled: hasLayer,
    },
    {
      id: 'layer.viaCut',
      label: 'Vrstva vyjmutím',
      shortcuts: ['Ctrl+Shift+J'],
      run: () => editor.layerViaCut(),
      isEnabled: () => hasPixelLayer() && hasSelection(),
    },
    {
      id: 'layer.selectPixels',
      label: 'Vybrat pixely',
      run: () => {
        if (editor.doc.activeLayerId) editor.selectLayerPixels(editor.doc.activeLayerId);
      },
      isEnabled: hasLayer,
    },

    // ---- Rastrová maska ----
    ...(
      [
        ['mask.revealAll', 'Přidat (odkrýt vše)', 'revealAll', false],
        ['mask.hideAll', 'Přidat (skrýt vše)', 'hideAll', false],
        ['mask.revealSelection', 'Odkrýt výběr', 'revealSelection', true],
        ['mask.hideSelection', 'Skrýt výběr', 'hideSelection', true],
        ['mask.fromTransparency', 'Z průhlednosti', 'fromTransparency', false],
      ] as const
    ).map(
      ([id, label, kind, needsSelection]): Action => ({
        id,
        label,
        run: () => editor.addMask(kind),
        // Masku má vrstva i skupina (ne vrstva úprav – ta ji má vždy).
        isEnabled: () => hasLayer() && !hasMask() && (!needsSelection || hasSelection()),
      }),
    ),
    { id: 'mask.delete', label: 'Smazat masku', run: () => editor.deleteMask(), isEnabled: hasMask },
    { id: 'mask.apply', label: 'Použít masku', run: () => editor.applyMask(), isEnabled: () => hasMask() && !editor.doc.activeLayer!.isGroup },
    {
      id: 'mask.toggle',
      label: 'Maska zapnutá',
      run: () => editor.toggleMask(),
      isEnabled: hasMask,
      isChecked: () => !!editor.doc.activeLayer?.mask && editor.doc.activeLayer.maskEnabled,
    },
    {
      id: 'mask.edit',
      label: 'Upravovat masku',
      shortcuts: ['Ctrl+\\'],
      run: () => editor.setMaskTarget(!editor.maskTarget),
      isEnabled: hasMask,
      isChecked: () => editor.maskTarget,
    },
    { id: 'mask.toSelection', label: 'Výběr z masky', run: () => editor.selectionFromMask(), isEnabled: hasMask },
    {
      id: 'layer.delete',
      label: 'Smazat vrstvu',
      run: () => editor.deleteActiveLayer(),
      isEnabled: () => editor.canDeleteSelection(),
    },
    {
      id: 'layer.front',
      label: 'Zcela dopředu',
      shortcuts: ['Ctrl+Shift+]'],
      run: () => void editor.shiftActiveLayer(1, true),
      isEnabled: () => editor.canShiftActive(1),
    },
    {
      id: 'layer.up',
      label: 'Posunout dopředu',
      shortcuts: ['Ctrl+]'],
      run: () => void editor.shiftActiveLayer(1),
      isEnabled: () => editor.canShiftActive(1),
    },
    {
      id: 'layer.down',
      label: 'Posunout dozadu',
      shortcuts: ['Ctrl+['],
      run: () => void editor.shiftActiveLayer(-1),
      isEnabled: () => editor.canShiftActive(-1),
    },
    {
      id: 'layer.back',
      label: 'Zcela dozadu',
      shortcuts: ['Ctrl+Shift+['],
      run: () => void editor.shiftActiveLayer(-1, true),
      isEnabled: () => editor.canShiftActive(-1),
    },

    {
      id: 'layer.clippingMask',
      label: 'Ořezová maska',
      shortcuts: ['Ctrl+Alt+G'],
      run: () => editor.toggleClippingMask(),
      isEnabled: () => editor.canToggleClipping(),
      isChecked: () => !!editor.doc.activeLayer?.clipped,
    },

    // ---- Zarovnání ----
    ...(
      [
        ['layer.alignLeft', 'Levé okraje', 'left'],
        ['layer.alignHCenter', 'Středy vodorovně', 'hcenter'],
        ['layer.alignRight', 'Pravé okraje', 'right'],
        ['layer.alignTop', 'Horní okraje', 'top'],
        ['layer.alignVCenter', 'Středy svisle', 'vcenter'],
        ['layer.alignBottom', 'Dolní okraje', 'bottom'],
      ] as const
    ).map(([id, label, kind]): Action => ({ id, label, run: () => editor.alignLayers(kind), isEnabled: hasLayer })),
    ...(
      [
        ['align.toAuto', 'Zarovnat k výběru / vrstvám navzájem', 'auto'],
        ['align.toCanvas', 'Zarovnat k plátnu', 'canvas'],
        ['align.toKey', 'Zarovnat ke klíčovému objektu (aktivní vrstva)', 'key'],
      ] as const
    ).map(([id, label, to]): Action => ({ id, label, run: () => {
        editor.alignTo = to;
      },
      isChecked: () => editor.alignTo === to })),
    {
      id: 'layer.arrangeGrid',
      label: 'Uspořádat do mřížky',
      run: () => editor.arrangeGrid(),
      isEnabled: () => editor.selectedRoots().length >= 2,
    },
    {
      id: 'layer.exportSelected',
      label: 'Uložit vybrané vrstvy…',
      isEnabled: hasLayer,
      run: async () => {
        const roots = editor.selectedRoots();
        const files = await exportLayers(
          roots.map((l) => ({ name: l.name, list: editor.subtree(l) })),
          editor.doc.width,
          editor.doc.height,
        );
        if (!files.length) return editor.notice('Vybrané vrstvy jsou prázdné – není co uložit.');
        if (files.length === 1) return downloadBlob(files[0].blob, files[0].name);
        downloadBlob(await zipFiles(files), `${baseName(editor.session.fileName)}-vrstvy.zip`);
      },
    },
    {
      id: 'layer.distributeH',
      label: 'Vodorovně (stejné mezery)',
      run: () => editor.distributeLayers('h'),
      isEnabled: () => editor.selectedRoots().length >= 3,
    },
    {
      id: 'layer.distributeV',
      label: 'Svisle (stejné mezery)',
      run: () => editor.distributeLayers('v'),
      isEnabled: () => editor.selectedRoots().length >= 3,
    },
    {
      id: 'layer.toggleVisible',
      label: 'Skrýt / zobrazit vrstvy',
      shortcuts: ['Ctrl+,'],
      run: () => {
        const active = editor.doc.activeLayer;
        if (active) editor.setSelectionProps({ visible: !active.visible }, active.visible ? 'Skrýt vrstvy' : 'Zobrazit vrstvy');
      },
      isEnabled: hasLayer,
    },

    // ---- Styly vrstvy ----
    {
      id: 'layer.blendingOptions',
      label: 'Možnosti prolnutí…',
      run: () => void editBlendingOptions(editor),
      isEnabled: hasLayer,
    },
    {
      id: 'layer.style',
      label: 'Styl vrstvy…',
      run: () => void editLayerStyle(editor),
      isEnabled: hasPixelLayer,
    },
    ...EFFECT_KINDS.map((k) => ({
      id: `layer.style.${k}`,
      label: `${EFFECT_NAMES[k]}…`,
      run: () => void editLayerStyle(editor, k),
      isEnabled: hasPixelLayer,
    })),
    {
      id: 'layer.clearStyle',
      label: 'Vymazat styl vrstvy',
      run: () => editor.setSelectionProps({ effects: null }, 'Vymazat styl vrstvy'),
      isEnabled: () => editor.selectedRoots().some((l) => hasActiveEffects(l.effects)),
    },

    // ---- Propojení a barevné štítky ----
    {
      id: 'layer.link',
      label: 'Propojit vrstvy',
      run: () => editor.toggleLink(),
      isEnabled: () => editor.selectedRoots().length > 1 || !!editor.doc.activeLayer?.linkGroup,
    },
    ...LAYER_COLORS.map(
      (c): Action => ({
        id: `layer.color.${c.value}`,
        label: c.label,
        run: () => editor.setSelectionProps({ color: c.value }, 'Barva vrstvy'),
        isEnabled: hasLayer,
        isChecked: () => (editor.doc.activeLayer?.color ?? 'none') === c.value,
      }),
    ),
    // ---- Skupiny ----
    { id: 'layer.newGroup', label: 'Skupina', run: () => editor.newGroup() },
    { id: 'layer.group', label: 'Seskupit vrstvy', shortcuts: ['Ctrl+G'], run: () => editor.groupActiveLayer(), isEnabled: hasLayer },
    {
      id: 'layer.ungroup',
      label: 'Zrušit seskupení',
      shortcuts: ['Ctrl+Shift+G'],
      run: () => editor.ungroupActive(),
      isEnabled: () => !!editor.doc.activeLayer && (editor.doc.activeLayer.isGroup || !!editor.doc.activeLayer.parentId),
    },

    // ---- Text ----
    {
      id: 'layer.rasterize',
      label: 'Rastrovat',
      run: () => {
        const layer = editor.doc.activeLayer;
        if (layer) editor.rasterizeLayer(layer, 'Rastrovat vrstvu');
      },
      isEnabled: () => !!editor.doc.activeLayer?.text,
    },
    {
      id: 'text.edit',
      label: 'Upravit text',
      run: () => {
        const layer = editor.doc.activeLayer;
        if (layer?.text) (editor.tools.get('text') as TextTool | undefined)?.editLayer(layer.id);
      },
      isEnabled: () => !!editor.doc.activeLayer?.text,
    },

    // ---- Slučování ----
    {
      id: 'layer.mergeDown',
      label: 'Sloučit dolů',
      shortcuts: ['Ctrl+E'],
      // Při výběru více vrstev sloučí všechny vybrané (Sloučit vrstvy).
      run: () => void (editor.multiSelection ? editor.mergeSelected() : editor.mergeDown()),
      isEnabled: () => editor.multiSelection || mergeDownTarget(editor.doc) !== null,
    },
    {
      id: 'layer.mergeVisible',
      label: 'Sloučit viditelné',
      shortcuts: ['Ctrl+Shift+E'],
      run: () => void editor.mergeVisible(),
      isEnabled: () => visibleLayers(editor.doc).length > 1,
    },
    {
      id: 'layer.flatten',
      label: 'Zploštit obraz',
      run: async () => {
        const hidden = editor.doc.layers.filter((l) => !l.visible).length;
        if (hidden && !(await confirmDialog('Zploštit obraz', `Zahodit skryté vrstvy (${hidden})?`))) return;
        editor.flattenImage();
      },
      isEnabled: () => editor.doc.layers.length > 1,
    },

    // ---- Zobrazení ----
    {
      id: 'view.zoomIn',
      label: 'Přiblížit',
      shortcuts: ['Ctrl++', 'Ctrl+=', 'Ctrl+Shift+=', 'Ctrl+Shift++'],
      run: view(() => editor.viewport.stepZoom(1)),
    },
    { id: 'view.zoomOut', label: 'Oddálit', shortcuts: ['Ctrl+-'], run: view(() => editor.viewport.stepZoom(-1)) },
    { id: 'view.fit', label: 'Přizpůsobit oknu', shortcuts: ['Ctrl+0'], run: () => app.fitView(true) },
    {
      id: 'view.actual',
      label: 'Pixel na pixel',
      shortcuts: ['Ctrl+1'],
      run: view(() => {
        editor.viewport.zoom = 1;
        editor.viewport.center(editor.doc.width, editor.doc.height);
      }),
    },
    {
      id: 'view.rulers',
      label: 'Pravítka',
      shortcuts: ['Ctrl+R'],
      run: () => {
        app.rulers.visible = !app.rulers.visible;
      },
      isChecked: () => app.rulers.visible,
    },
    {
      id: 'view.fullscreen',
      label: 'Celá obrazovka',
      run: () => {
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen();
      },
      isChecked: () => !!document.fullscreenElement,
    },

    // ---- Pomocné prvky, vodítka, přichytávání ----
    ...viewToggles(editor),
    { id: 'view.clearGuides', label: 'Smazat vodítka', run: () => editor.clearGuides(), isEnabled: () => editor.doc.guides.length > 0 },
    { id: 'view.clearSlices', label: 'Smazat řezy', run: () => editor.clearSlices(), isEnabled: () => editor.doc.slices.length > 0 },
    {
      id: 'view.addGuide',
      label: 'Nové vodítko…',
      run: async () => {
        const v = await showForm('Nové vodítko', [
          {
            kind: 'select',
            key: 'dir',
            label: 'Orientace',
            value: 'h',
            options: [
              { value: 'h', label: 'Vodorovné' },
              { value: 'v', label: 'Svislé' },
            ],
          },
          { kind: 'number', key: 'pos', label: 'Poloha', value: 0, min: -100000, max: 100000, step: 1, unit: 'px' },
        ]);
        if (v) editor.addGuide({ dir: v.dir === 'v' ? 'v' : 'h', pos: Number(v.pos) });
      },
    },

    // ---- Barvy a štětec ----
    {
      id: 'color.swap',
      label: 'Prohodit barvy',
      shortcuts: ['X'],
      run: () => editor.updateSettings({ color: editor.settings.secondaryColor, secondaryColor: editor.settings.color }),
    },
    {
      id: 'color.reset',
      label: 'Výchozí barvy',
      shortcuts: ['D'],
      run: () => editor.updateSettings({ color: '#000000', secondaryColor: '#ffffff' }),
    },
    {
      id: 'brush.smaller',
      label: 'Zmenšit štětec',
      shortcuts: ['['],
      run: () => editor.updateSettings({ brushSize: Math.max(1, Math.round(editor.settings.brushSize / 1.2)) }),
    },
    {
      id: 'brush.bigger',
      label: 'Zvětšit štětec',
      shortcuts: [']'],
      run: () => editor.updateSettings({ brushSize: Math.min(500, Math.round(editor.settings.brushSize * 1.2) + 1) }),
    },
    // Tvrdost kulaté špičky po 25 % (jako ve Photoshopu).
    {
      id: 'brush.softer',
      label: 'Měkčí štětec',
      shortcuts: ['Shift+['],
      run: () => editor.updateBrushTip({ hardness: Math.max(0, Math.ceil(editor.brushTip.hardness * 4 - 1e-9) / 4 - 0.25) }),
    },
    {
      id: 'brush.harder',
      label: 'Tvrdší štětec',
      shortcuts: ['Shift+]'],
      run: () => editor.updateBrushTip({ hardness: Math.min(1, Math.floor(editor.brushTip.hardness * 4 + 1e-9) / 4 + 0.25) }),
    },
    {
      id: 'brush.newPreset',
      label: 'Nová předvolba štětce…',
      run: () => void newBrushPreset(editor),
    },
    {
      id: 'brush.reset',
      label: 'Výchozí štětec',
      run: () => editor.updateBrushTip({ ...DEFAULT_TIP }),
    },
  );

  // ---- Obraz → Úpravy ----
  /** Vrstva s pixely, které jde trvale upravit (ne vrstva úprav), nebo maska skupiny jako cíl úprav. */
  const canAdjust = () => {
    if (editor.targetChannel) return true;
    const l = editor.doc.activeLayer;
    if (l?.isGroup) return editor.maskTarget && !!l.mask;
    return hasPixelLayer() && !l!.adjustment;
  };
  editor.actions.register(...adjustmentActions(editor, canAdjust, () => true), ...fillLayerActions(editor, () => true));
  editor.actions.register(...filterActions(editor));
  editor.actions.register(...channelActions(editor));
  editor.actions.register(...pathActions(editor));
  editor.actions.register({
    id: 'layer.editContent',
    label: 'Upravit obsah vrstvy…',
    isEnabled: () => {
      const l = editor.doc.activeLayer;
      return !!l && (!!l.adjustment || !!l.fill || !!l.text);
    },
    run: () => {
      const l = editor.doc.activeLayer;
      if (!l) return;
      if (l.adjustment) return editAdjustmentLayer(editor, l);
      if (l.fill) return editFillLayer(editor, l);
      if (l.text) editor.actions.run('text.edit');
    },
  });

  // ---- Okno: panely v doku ----
  const panels: Array<[string, string]> = [
    ['channels', 'Kanály'],
    ['history', 'Historie'],
    ['layers', 'Vrstvy'],
    ['paths', 'Cesty'],
    ['swatches', 'Vzorník'],
  ];
  editor.actions.register({ id: 'window.info', label: 'Info', run: () => app.showPanel('info') });
  editor.actions.register({ id: 'window.navigator', label: 'Navigátor', run: () => app.showPanel('navigator') });
  editor.actions.register({ id: 'window.brush', label: 'Štětec', shortcuts: ['F5'], run: () => app.showPanel('brush') });
  editor.actions.register({ id: 'window.character', label: 'Znak', run: () => app.showPanel('text') });
  editor.actions.register({ id: 'window.paragraph', label: 'Odstavec', run: () => app.showPanel('text') });
  for (const [id, label] of panels) editor.actions.register({ id: `window.${id}`, label, run: () => app.showPanel(id) });
}

/** Přepínače menu Zobrazení (pomocné prvky, vodítka, přichytávání); stav se pamatuje v předvolbách. */
function viewToggles(editor: Editor): Action[] {
  const toggle = (id: string, label: string, key: keyof ViewOptions, shortcuts?: string[], isEnabled?: () => boolean): Action => ({
    id,
    label,
    shortcuts,
    isEnabled,
    run: () => {
      editor.setViewOptions({ [key]: !editor.viewOptions[key] });
      savePreferences({ viewOptions: editor.viewOptions });
    },
    isChecked: () => editor.viewOptions[key],
  });
  const snapOn = () => editor.viewOptions.snap;
  return [
    toggle('view.extras', 'Pomocné prvky', 'extras', ['Ctrl+H']),
    toggle('view.guides', 'Vodítka', 'guides', ['Ctrl+;']),
    toggle('view.grid', 'Mřížka', 'grid', ["Ctrl+'"]),
    toggle('view.slices', 'Řezy', 'slices'),
    toggle('view.selectionEdges', 'Okraje výběru', 'selectionEdges'),
    toggle('view.snap', 'Přichytávání', 'snap', ['Ctrl+Shift+;']),
    toggle('view.snapGuides', 'Vodítka', 'snapGuides', undefined, snapOn),
    toggle('view.snapGrid', 'Mřížka', 'snapGrid', ["Ctrl+Shift+'"], snapOn),
    toggle('view.snapSlices', 'Řezy', 'snapSlices', undefined, snapOn),
    toggle('view.snapLayers', 'Vrstvy', 'snapLayers', undefined, snapOn),
    toggle('view.snapDocument', 'Hranice dokumentu', 'snapDocument', undefined, snapOn),
    toggle('view.lockGuides', 'Zamknout vodítka', 'lockGuides', ['Ctrl+Alt+;']),
  ];
}
