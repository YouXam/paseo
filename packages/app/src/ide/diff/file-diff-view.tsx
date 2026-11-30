import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { Button } from "@/components/ui/button";
import type { FileDiffViewProps } from "./types";

/** The editor diff view needs a browser; native builds offer the Changes view instead. */
export function FileDiffView({ onOpenChanges }: FileDiffViewProps) {
  const { t } = useTranslation();
  return (
    <View style={styles.center}>
      <Text style={styles.text}>{t("panels.fileDiff.webOnly")}</Text>
      <Button variant="outline" size="sm" onPress={onOpenChanges}>
        {t("panels.fileDiff.openChanges")}
      </Button>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing[3],
    padding: theme.spacing[6],
  },
  text: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.base, textAlign: "center" },
}));
