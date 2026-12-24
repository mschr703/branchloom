# Wenn die Anzeige ausfällt

Projekte, Gespräche und Agentenläufe liegen im Hauptprozess. Ein Fehler in der Anzeige beendet sie nicht.

- **Eine Ansicht, das Gespräch oder eine Karte lässt sich nicht zeichnen:** Nur dieser Teil zeigt eine Meldung, Navigation und andere Ansichten bleiben bedienbar. **Noch einmal versuchen** zeichnet den Teil neu. Hilft das nicht, bietet die Meldung **Branchloom neu laden** an. Eine andere Ansicht oder Karte beginnt immer frisch.
- **Fehler kopieren** legt die technische Meldung in die Zwischenablage. Branchloom sendet sie nirgendwohin.
- **Der ganze Fensterprozess endet**, zum Beispiel aus Speichermangel: Das Fenster lädt sich selbst neu. Fällt es immer wieder aus, wartet es dazwischen 5, 30 und dann jeweils 60 Sekunden.

Text, der noch nicht gespeichert war, kann dabei verloren gehen. Entwürfe im Team bleiben, soweit sie schon übertragen oder in der lokalen Ablage für Entwürfe abgelegt waren.

Code: `src/renderer/components/ViewBoundary.tsx`, `src/main/window-recovery.ts`. Neue große Teile der Oberfläche bekommen eine eigene `ViewBoundary`.
