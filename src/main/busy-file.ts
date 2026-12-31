const PAUSES_MS = [20, 50, 100, 200, 400, 800];
const mayPass = new Set(['EBUSY', 'EPERM', 'EACCES']);

/** Another program has the file open. That says nothing about what is in it. */
export const isBusy = (error: unknown): boolean => mayPass.has((error as NodeJS.ErrnoException | null)?.code ?? '');

/** Another program, for example a virus scanner, often has a file open only for a moment. Windows refuses to replace it meanwhile. */
export async function onceFree<T>(use: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await use(); }
    catch (error) {
      const pause = PAUSES_MS[attempt];
      if (!pause || !isBusy(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  }
}
