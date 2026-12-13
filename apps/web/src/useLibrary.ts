import { ref } from "vue";
import {
  deleteGame,
  getGame,
  listGames,
  saveGame,
  touchGame,
  type StoredGame,
} from "./library.ts";

export function useLibrary(options: {
  onPlay: (name: string, bytes: Uint8Array) => void;
  onError: (error: unknown) => void;
}) {
  const games = ref<StoredGame[]>([]);
  const unavailable = ref(false);

  async function refresh(): Promise<void> {
    try {
      games.value = await listGames();
    } catch (error) {
      console.warn("游戏库不可用", error);
      unavailable.value = true;
      games.value = [];
    }
  }

  async function importFile(file: File): Promise<void> {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await saveGame(file.name, bytes);
      await refresh();
      options.onPlay(file.name, bytes);
    } catch (error) {
      options.onError(error);
    }
  }

  async function play(id: string): Promise<void> {
    try {
      const game = await getGame(id);
      if (!game) return;
      await touchGame(id);
      options.onPlay(game.name, game.bytes);
      await refresh();
    } catch (error) {
      options.onError(error);
    }
  }

  async function exportGame(id: string): Promise<void> {
    try {
      const game = await getGame(id);
      if (!game) return;
      const url = URL.createObjectURL(
        new Blob([game.bytes.slice().buffer], { type: "application/java-archive" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = game.name.endsWith(".jar") ? game.name : `${game.name}.jar`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      options.onError(error);
    }
  }

  async function remove(id: string): Promise<void> {
    try {
      await deleteGame(id);
      await refresh();
    } catch (error) {
      options.onError(error);
    }
  }

  return { games, unavailable, refresh, importFile, play, exportGame, remove };
}
