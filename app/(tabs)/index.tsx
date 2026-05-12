import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";
import * as Notifications from "expo-notifications";
import Constants from "expo-constants";
import { useState, useEffect, useRef } from "react";
import {
  ActivityIndicator,
  Alert,
  Button,
  Image,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { supabase } from "@/utils/supabase";

type PhotoEntry = {
  latitude: string;
  longitude: string;
  image_url: string;
};

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

async function sendPushNotification(
  expoPushToken: string,
  success: boolean,
  latitude: number,
  longitude: number
) {
  const message = {
    to: expoPushToken,
    sound: "default",
    title: success ? "Upload Berhasil" : "Upload Gagal",
    body: success
      ? `Data berhasil masuk ke database.\nLat: ${latitude.toFixed(6)}, Lng: ${longitude.toFixed(6)}`
      : `Data gagal masuk ke database.\nLat: ${latitude.toFixed(6)}, Lng: ${longitude.toFixed(6)}`,
    data: { latitude, longitude, success },
  };

  await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Accept-encoding": "gzip, deflate",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(message),
  });
}

function handleRegistrationError(errorMessage: string) {
  Alert.alert("Notification Error", errorMessage);
  throw new Error(errorMessage);
}

async function registerForPushNotificationsAsync() {
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", {
      name: "default",
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: "#FF231F7C",
    });
  }

  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;
  if (existingStatus !== "granted") {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }
  if (finalStatus !== "granted") {
    handleRegistrationError("Permission not granted to get push token for push notification!");
    return;
  }

  const projectId =
    Constants?.expoConfig?.extra?.eas?.projectId ?? Constants?.easConfig?.projectId;
  if (!projectId) {
    handleRegistrationError("Project ID not found");
    return;
  }

  try {
    return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  } catch (e: unknown) {
    handleRegistrationError(`${e}`);
  }
}

export default function HomeScreen() {
  const [image, setImage] = useState<string | null>(null);
  const [location, setLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [savedPhotos, setSavedPhotos] = useState<PhotoEntry[]>([]);
  const [expoPushToken, setExpoPushToken] = useState("");
  const [notification, setNotification] = useState<Notifications.Notification | undefined>(undefined);

  const notificationListener = useRef<Notifications.EventSubscription>();
  const responseListener = useRef<Notifications.EventSubscription>();

  useEffect(() => {
    registerForPushNotificationsAsync()
      .then((token) => setExpoPushToken(token ?? ""))
      .catch((error: any) => setExpoPushToken(`${error}`));

    notificationListener.current = Notifications.addNotificationReceivedListener((notif) => {
      setNotification(notif);
    });

    responseListener.current = Notifications.addNotificationResponseReceivedListener((_response) => {});

    return () => {
      notificationListener.current?.remove();
      responseListener.current?.remove();
    };
  }, []);

  const openCamera = async () => {
    const camPerm = await ImagePicker.requestCameraPermissionsAsync();
    if (!camPerm.granted) {
      Alert.alert("Permission Denied", "Camera permission is required.");
      return;
    }

    const locPerm = await Location.requestForegroundPermissionsAsync();
    if (!locPerm.granted) {
      Alert.alert("Permission Denied", "Location permission is required.");
      return;
    }

    const result = await ImagePicker.launchCameraAsync({ quality: 0.7 });
    if (result.canceled) return;

    const loc = await Location.getCurrentPositionAsync({});
    setImage(result.assets[0].uri);
    setLocation({ latitude: loc.coords.latitude, longitude: loc.coords.longitude });
  };

  const openGallery = async () => {
    const galleryPerm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!galleryPerm.granted) {
      Alert.alert("Permission Denied", "Gallery permission is required.");
      return;
    }

    const locPerm = await Location.requestForegroundPermissionsAsync();
    if (!locPerm.granted) {
      Alert.alert("Permission Denied", "Location permission is required.");
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({ quality: 0.7 });
    if (result.canceled) return;

    const loc = await Location.getCurrentPositionAsync({});
    setImage(result.assets[0].uri);
    setLocation({ latitude: loc.coords.latitude, longitude: loc.coords.longitude });
  };

  const uploadToSupabase = async () => {
    if (!image || !location) {
      Alert.alert("Error", "Please take or select a photo first.");
      return;
    }

    setLoading(true);
    try {
      const response = await fetch(image);
      const blob = await response.blob();
      const arrayBuffer = await new Response(blob).arrayBuffer();
      const uint8Array = new Uint8Array(arrayBuffer);

      const fileName = `photo-${Date.now()}.jpeg`;
      const filePath = `camera/${fileName}`;

      const { error: uploadError } = await supabase.storage
        .from("images")
        .upload(filePath, uint8Array, { contentType: "image/jpeg" });

      if (uploadError) throw uploadError;

      const { data: urlData } = supabase.storage
        .from("images")
        .getPublicUrl(filePath);

      const imageUrl = urlData.publicUrl;

      const { error: insertError } = await supabase.from("photo").insert([
        {
          latitude: location.latitude.toString(),
          longitude: location.longitude.toString(),
          image_url: imageUrl,
        },
      ]);

      if (insertError) throw insertError;

      setSavedPhotos((prev) => [
        {
          latitude: location.latitude.toString(),
          longitude: location.longitude.toString(),
          image_url: imageUrl,
        },
        ...prev,
      ]);

      if (expoPushToken) {
        await sendPushNotification(expoPushToken, true, location.latitude, location.longitude);
      }

      Alert.alert("Success", "Photo and location saved to Supabase!");
      setImage(null);
      setLocation(null);
    } catch (error: any) {
      if (expoPushToken && location) {
        await sendPushNotification(expoPushToken, false, location.latitude, location.longitude);
      }
      Alert.alert("Error", error?.message ?? "Failed to upload to Supabase.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Week 12 – Notifications</Text>
      <Text style={styles.subtitle}>Camera + Geolocation + Supabase + Push Notification</Text>

      <View style={styles.tokenBox}>
        <Text style={styles.tokenLabel}>Expo Push Token:</Text>
        <Text style={styles.tokenText} numberOfLines={2} ellipsizeMode="middle">
          {expoPushToken || "Registering..."}
        </Text>
      </View>

      {notification && (
        <View style={styles.notifBox}>
          <Text style={styles.notifTitle}>Last Notification</Text>
          <Text style={styles.notifText}>
            {notification.request.content.title}
          </Text>
          <Text style={styles.notifBody}>
            {notification.request.content.body}
          </Text>
        </View>
      )}

      <View style={styles.buttonRow}>
        <Button title="Open Camera" onPress={openCamera} />
        <View style={{ width: 12 }} />
        <Button title="Open Gallery" onPress={openGallery} />
      </View>

      {image && (
        <View style={styles.previewBox}>
          <Image source={{ uri: image }} style={styles.image} />
          {location && (
            <View style={styles.coordBox}>
              <Text style={styles.coordLabel}>📍 Location captured</Text>
              <Text style={styles.coordText}>Lat : {location.latitude.toFixed(6)}</Text>
              <Text style={styles.coordText}>Lng : {location.longitude.toFixed(6)}</Text>
            </View>
          )}
          <View style={{ marginTop: 12 }}>
            {loading ? (
              <ActivityIndicator size="large" color="#2196F3" />
            ) : (
              <Button title="Upload to Supabase" onPress={uploadToSupabase} />
            )}
          </View>
        </View>
      )}

      {savedPhotos.length > 0 && (
        <View style={styles.historyBox}>
          <Text style={styles.historyTitle}>Uploaded Photos</Text>
          {savedPhotos.map((p, i) => (
            <View key={i} style={styles.historyItem}>
              <Image source={{ uri: p.image_url }} style={styles.thumbImage} />
              <View style={styles.historyCoords}>
                <Text style={styles.coordText}>Lat : {p.latitude}</Text>
                <Text style={styles.coordText}>Lng : {p.longitude}</Text>
              </View>
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    alignItems: "center",
    padding: 24,
    backgroundColor: "#f5f7fb",
  },
  title: {
    fontSize: 22,
    fontWeight: "bold",
    marginBottom: 4,
    color: "#1f2937",
  },
  subtitle: {
    fontSize: 13,
    color: "#6b7280",
    marginBottom: 16,
  },
  tokenBox: {
    width: "100%",
    backgroundColor: "#eff6ff",
    borderRadius: 8,
    padding: 10,
    marginBottom: 12,
  },
  tokenLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: "#1d4ed8",
    marginBottom: 2,
  },
  tokenText: {
    fontSize: 11,
    color: "#374151",
  },
  notifBox: {
    width: "100%",
    backgroundColor: "#f0fdf4",
    borderRadius: 8,
    padding: 10,
    marginBottom: 12,
    borderLeftWidth: 4,
    borderLeftColor: "#22c55e",
  },
  notifTitle: {
    fontSize: 12,
    fontWeight: "600",
    color: "#166534",
    marginBottom: 2,
  },
  notifText: {
    fontSize: 13,
    fontWeight: "bold",
    color: "#1f2937",
  },
  notifBody: {
    fontSize: 12,
    color: "#374151",
  },
  buttonRow: {
    flexDirection: "row",
    marginBottom: 20,
  },
  previewBox: {
    width: "100%",
    alignItems: "center",
    backgroundColor: "#fff",
    borderRadius: 12,
    padding: 16,
    marginBottom: 20,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 3,
  },
  image: {
    width: 260,
    height: 260,
    borderRadius: 10,
  },
  coordBox: {
    marginTop: 12,
    width: "100%",
    backgroundColor: "#f0fdf4",
    borderRadius: 8,
    padding: 10,
  },
  coordLabel: {
    fontWeight: "600",
    fontSize: 14,
    marginBottom: 4,
    color: "#166534",
  },
  coordText: {
    fontSize: 13,
    color: "#374151",
  },
  historyBox: {
    width: "100%",
  },
  historyTitle: {
    fontSize: 16,
    fontWeight: "600",
    marginBottom: 10,
    color: "#1f2937",
  },
  historyItem: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#fff",
    borderRadius: 10,
    padding: 10,
    marginBottom: 10,
    gap: 12,
    elevation: 2,
  },
  thumbImage: {
    width: 70,
    height: 70,
    borderRadius: 8,
  },
  historyCoords: {
    flex: 1,
  },
});
