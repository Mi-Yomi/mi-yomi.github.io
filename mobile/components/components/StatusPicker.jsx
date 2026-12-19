import { useState } from 'react';
import { Modal, View, Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { LIBRARY_STATUSES } from '../../lib/libraryStatuses';
import { useData } from '../../providers/DataProvider';
import { theme } from '../../theme';

export default function StatusPicker({ item, type, onClose }) {
    const { getItemStatus, setItemStatus } = useData();
    const currentStatus = getItemStatus(item.id, type);
    const [saving, setSaving] = useState(false);
    const saveStatus = async (status) => {
        if (saving) return;
        setSaving(true);
        try {
            if (await setItemStatus(item, type, status)) onClose();
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal transparent animationType="fade" onRequestClose={onClose}>
            <View style={styles.statusOverlay}>
                <ScrollView style={styles.statusModal} contentContainerStyle={{ padding: 24 }}>
                    <Text style={styles.statusTitle}>Статус в библиотеке</Text>
                    {LIBRARY_STATUSES.map(st => (
                        <Pressable key={st.id} disabled={saving} accessibilityRole="button" accessibilityState={{ selected: st.id === currentStatus }}
                            onPress={() => saveStatus(st.id)} style={[styles.statusOption, { borderColor: st.color }]}>
                            <Text style={[styles.statusOptionText, { color: st.color }]}>{st.icon} {st.label}{st.id === currentStatus ? '  ✓' : ''}</Text>
                        </Pressable>
                    ))}
                    {currentStatus && <Text style={styles.epLabel}>Нажмите отмеченный статус, чтобы снять его.</Text>}
                    <Pressable onPress={onClose} style={styles.statusCancel}>
                        <Text style={styles.actionBtnText}>Отмена</Text>
                    </Pressable>
                </ScrollView>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    statusOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.8)', justifyContent: 'center', padding: 24, zIndex: 10 },
    statusModal: { backgroundColor: theme.surface, borderRadius: 20, flexGrow: 0 },
    statusTitle: { fontSize: 18, fontWeight: '800', color: theme.text, marginBottom: 16 },
    statusOption: { padding: 16, borderRadius: 12, borderWidth: 1, marginBottom: 8 },
    statusOptionText: { fontSize: 15, fontWeight: '700' },
    statusCancel: { marginTop: 12, padding: 14, alignItems: 'center' },
    actionBtnText: { color: theme.text, fontSize: 13, fontWeight: '700' },
    epLabel: { fontSize: 13, color: theme.textMuted, marginBottom: 8 },
});
