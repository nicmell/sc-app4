import { Tabs, TabsContent, TabsList, TabsTrigger } from "ui-components";

import type { ReactElement } from "react";

export const title = "Tabs";

export default function TabsDemo(): ReactElement {
  return (
    <Tabs defaultValue="palette" className="wide">
      <TabsList>
        <TabsTrigger value="palette">Palette</TabsTrigger>
        <TabsTrigger value="configure">Configure</TabsTrigger>
      </TabsList>
      <TabsContent value="palette">
        The items to drag into the layout.
      </TabsContent>
      <TabsContent value="configure">The fields of the selection.</TabsContent>
    </Tabs>
  );
}
