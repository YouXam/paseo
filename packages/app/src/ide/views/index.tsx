import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";

export type IdeViewKind = "search" | "problems" | "source_control" | "git_history";

/** The IDE views need a browser; native builds offer Files and Changes instead. */
export function IdeView(_props: { kind: IdeViewKind }) {
  const { t } = useTranslation();
  return (
    <View style={styles.center}>
      <Text style={styles.text}>{t("panels.ide.webOnly")}</Text>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: theme.spacing[6] },
  text: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.base, textAlign: "center" },
}));
