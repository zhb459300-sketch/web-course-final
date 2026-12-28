package edu.campus.repair.manage;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.server.ResponseStatusException;

class ImageManageTest {
  @TempDir Path folder;
  final Map<String, Object> actor = Map.of("role", "USER", "id", 1L);
  final RepairManage orders = mock(RepairManage.class);

  @ParameterizedTest
  @CsvSource({
    "1,123456",
    "2,321654",
    "3,654321",
    "4,456123",
    "5,142536",
    "6,415263",
    "7,635241",
    "8,362514"
  })
  void exifDirections(int tag, String expected) {
    var image = new BufferedImage(3, 2, BufferedImage.TYPE_3BYTE_BGR);
    for (int i = 0; i < 6; i++) image.setRGB(i % 3, i / 3, i + 1);
    var result = ImageManage.orient(image, tag);
    assertEquals(tag >= 5 ? 2 : 3, result.getWidth());
    assertEquals(tag >= 5 ? 3 : 2, result.getHeight());
    var pixels = new StringBuilder();
    for (int y = 0; y < result.getHeight(); y++)
      for (int x = 0; x < result.getWidth(); x++) pixels.append(result.getRGB(x, y) & 255);
    assertEquals(expected, pixels.toString());
  }

  private MockMultipartFile png() throws Exception {
    var image = new BufferedImage(10, 15, BufferedImage.TYPE_INT_ARGB);
    image.setRGB(2, 3, 0x80008020);
    var out = new ByteArrayOutputStream();
    ImageIO.write(image, "png", out);
    return new MockMultipartFile("file", "snapshot.png", "image/png", out.toByteArray());
  }

  @Test
  void pngTransparencyAndExistingFilesRemainReadable() throws Exception {
    var service = new ImageManage(orders, folder.toString());
    String id = service.upload(1, png(), actor);
    verify(orders).attachment(1, actor, id, "image/png");
    when(orders.attachment(id, actor)).thenReturn(Map.of("content_type", "image/png"));
    var image = ImageIO.read(service.find(id, actor).toFile());
    assertEquals(0x80008020, image.getRGB(2, 3));
    Files.delete(folder.resolve(id + ".png"));
    assertEquals(
        404,
        assertThrows(ResponseStatusException.class, () -> service.find(id, actor))
            .getStatusCode()
            .value());
  }

  @Test
  void rejectedWritesLeaveNoFilesOrOccupiedSlots() throws Exception {
    var service = new ImageManage(orders, folder.toString());
    doThrow(new IllegalStateException())
        .when(orders)
        .attachment(eq(1L), eq(actor), anyString(), anyString());
    for (int i = 0; i < 3; i++)
      assertThrows(IllegalStateException.class, () -> service.upload(1, png(), actor));
    try (var paths = Files.list(folder)) {
      assertEquals(0, paths.count());
    }
  }
}
