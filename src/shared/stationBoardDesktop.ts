import type { BoardActivity, BoardCachedPage, BoardHosts, BoardSection } from './stationBoardWire';

export {
  BoardActivity,
  BoardCachedPage,
  BoardHosts,
  BoardIndexRow,
  BoardPostRow,
  type BoardSection,
} from './stationBoardWire';

export interface BoardDesktopApi {
  boardHosts(profile: string, radio: string): Promise<typeof BoardHosts.Type>;
  boardPage(
    profile: string,
    radio: string,
    host: string,
    section: BoardSection,
    offset: number,
    entry?: string,
  ): Promise<typeof BoardCachedPage.Type>;
  boardActivity(profile: string, radio: string, host: string): Promise<typeof BoardActivity.Type>;
}
