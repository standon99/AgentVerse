// User-made pixel art for the village: the piece model, a pixel toolkit for the editor, image
// import, a procedural artist and a model artist, and a shareable library. Pure logic, no screen.

export { MASTER_PALETTE, TRANSPARENT, MAX_INDEX, OUTLINE_INDEX, OUTLINE_INDICES, ramp, rampsOf, isPaletteIndex, colourOf, hexToRgb, rgbToHex, type Palette, type Ramp, type Rgb } from './kit/palette.js';
export { PaletteMatcher, rgbToOklab, labDistance, type Lab } from './kit/colour-match.js';
export { TILE_SIZE, MIN_FOOTPRINT, MAX_FOOTPRINT, CANVAS_SIZES, CONVENTION_TEXT, canvasFor, anchorFor, sizeForHeight, allFootprints, isFootprint, footprintLabel, type Canvas, type CanvasSize, type Footprint } from './kit/conventions.js';

export { PixelGrid, MAX_GRID_SIDE } from './grid/pixel-grid.js';
export { ALPHABET, charOf, indexOfChar, encodeRows, decodeRows } from './grid/encoding.js';
export { setPixel, drawLine, linePoints, drawRect, floodFill, replaceColour, flipHorizontal, flipVertical, mirror, shift, clear, resizeCanvas, resizeToFootprint, autoOutline, outlineCoverage } from './grid/toolkit.js';
export { gridToRgba, rgbaToGrid, ALPHA_THRESHOLD, type RgbaImage } from './grid/rgba.js';
export { checkConventions, checkRgba, passesConventions, GROUND_ROWS, OUTLINE_MIN_COVERAGE, type ConventionIssue, type IssueCode, type IssueSeverity, type CheckOptions } from './grid/check.js';
export { EditHistory, DEFAULT_HISTORY_LIMIT } from './grid/history.js';

export {
  PIECE_FORMAT,
  PIECE_VERSION,
  MAX_TITLE_LENGTH,
  MAX_DESCRIPTION_LENGTH,
  MAX_TAGS,
  MAX_REQUEST_LENGTH,
  slugify,
  pieceIdFor,
  artFromGrid,
  createPiece,
  gridOf,
  withArt,
  withDetails,
  withFootprint,
  toCustomKind,
  validatePiece,
  type CustomPiece,
  type PieceArt,
  type Provenance,
  type BuildSpec,
  type NewPiece,
  type PieceDetails,
  type PieceResult,
  type ValidateOptions,
} from './piece/piece.js';

export { importImage, MAX_IMPORT_SIDE, type ImportOptions, type ImportReport, type ImportResult } from './import/import-image.js';

export { ProceduralArtist, ARCHETYPES, titleFromText, type ArtRequest, type ProceduralResult, type ProceduralArtistDeps } from './artist/procedural/procedural-artist.js';
export type { Archetype, Style, DrawContext, Drawn } from './artist/procedural/archetype.js';
export type { MatchKind } from './artist/procedural/request.js';
export { WORKED_EXAMPLES, exampleGrid, exampleOnCanvas, type WorkedExample } from './kit/examples.js';

export type { TextModel, TextRequest, TextReply, ChatMessage, ArtFailureKind } from './artist/model/text-model.js';
export { AnthropicTextModel, DEFAULT_ART_MODEL, describeArtError, type AnthropicTextModelOptions, type Effort, type StreamingMessagesClient } from './artist/model/anthropic-text-model.js';
export { OpenAiCompatibleTextModel, type OpenAiCompatibleTextOptions } from './artist/model/openai-text-model.js';
export { buildArtSystem, buildArtUserText, artReplySchema, estimateTokens, PROMPT_EXAMPLES, EXTRA_CHARS, MAX_EXTRA_COLOURS } from './artist/model/prompt.js';
export { readArtReply, type Repair, type RepairCode, type ReadReply } from './artist/model/reply.js';
export { scoreArt, type ArtScore } from './artist/model/score.js';
export { ModelArtist, ART_PRICES, costOf, estimateDraw, expectedReplyChars, type ModelArtRequest, type ModelDrawResult, type ModelArtistDeps, type DrawEstimate } from './artist/model/model-artist.js';

export { InMemoryPieceLibrary, type PieceLibrary, type LibraryResult } from './library/library.js';
export { exportPack, exportPiece, importArt, addToLibrary, PACK_FORMAT, PACK_VERSION, IMPORT_LIMITS, type PiecePack, type PieceLimits, type Rejected, type ImportArtResult, type Conflict, type AddOutcome } from './library/pack.js';
