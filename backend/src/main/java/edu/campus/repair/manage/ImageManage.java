package edu.campus.repair.manage;

import static edu.campus.repair.manage.RepairManage.fail;
import static org.springframework.http.HttpStatus.*;

import com.drew.imaging.jpeg.JpegMetadataReader;
import com.drew.imaging.jpeg.JpegProcessingException;
import com.drew.metadata.exif.ExifIFD0Directory;
import com.drew.metadata.exif.ExifReader;
import java.awt.geom.AffineTransform;
import java.awt.image.BufferedImage;
import java.io.BufferedInputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.stream.FileImageOutputStream;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

@Service
public class ImageManage {
  private final RepairManage orders;
  private final Path directory;
  // Bound decoded rasters across requests on the 256 MiB deployment.
  private final Semaphore slots = new Semaphore(2, true);

  public ImageManage(RepairManage orders, @Value("${app.upload-dir}") String directory) {
    this.orders = orders;
    this.directory = Path.of(directory).toAbsolutePath().normalize();
  }

  public Path find(String key, Map<String, Object> actor) {
    if (!key.matches("[a-f0-9-]{36}")) throw fail(NOT_FOUND, "图片不存在");
    var record = orders.attachment(key, actor);
    Path path =
        directory.resolve(
            key + ("image/jpeg".equals(record.get("content_type")) ? ".jpg" : ".png"));
    if (!Files.isRegularFile(path)) throw fail(NOT_FOUND, "图片不存在");
    return path;
  }

  public String upload(long id, MultipartFile file, Map<String, Object> actor) throws IOException {
    orders.accessible(id, actor);
    RepairManage.role(actor, "USER", "WORKER");
    if (file.isEmpty() || file.getSize() > 5 * 1024 * 1024)
      throw fail(BAD_REQUEST, "图片须为 5MB 以内的 PNG/JPEG");
    try {
      if (!slots.tryAcquire(12, TimeUnit.SECONDS)) throw fail(SERVICE_UNAVAILABLE, "图片处理繁忙，请稍后重试");
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      throw fail(SERVICE_UNAVAILABLE, "图片处理已中断，请稍后重试");
    }
    try {
      return save(id, decode(file), actor);
    } finally {
      slots.release();
    }
  }

  private record Photo(BufferedImage picture, boolean jpeg) {}

  private Photo decode(MultipartFile file) throws IOException {
    try (var input = file.getInputStream();
        var stream = ImageIO.createImageInputStream(input)) {
      var readers = ImageIO.getImageReaders(stream);
      if (!readers.hasNext()) throw fail(BAD_REQUEST, "图片格式无效，请选择 JPEG 或 PNG");
      var reader = readers.next();
      try {
        reader.setInput(stream, true, true);
        String format = reader.getFormatName().toUpperCase(Locale.ROOT);
        boolean jpeg = format.equals("JPEG") || format.equals("JPG");
        int width = reader.getWidth(0), height = reader.getHeight(0);
        long pixels = (long) width * height;
        if ((!jpeg && !format.equals("PNG")) || pixels > 16_000_000)
          throw fail(BAD_REQUEST, "仅支持不超过 1600 万像素的 PNG/JPEG");
        var params = reader.getDefaultReadParam();
        // Subsample during decoding. PNG can carry 16-bit channels and transparency.
        int step = pixels > (jpeg ? 6_000_000 : 4_000_000) ? 2 : 1;
        step = Math.max(step, (Math.max(width, height) + 8191) / 8192);
        params.setSourceSubsampling(step, step, 0, 0);
        int orientation = jpeg ? orientation(file) : 1;
        BufferedImage picture = reader.read(0, params);
        return new Photo(jpeg ? orient(picture, orientation) : picture, jpeg);
      } catch (IOException | IllegalArgumentException e) {
        throw fail(BAD_REQUEST, "图片不完整或无法读取，请重新选择");
      } finally {
        reader.dispose();
      }
    }
  }

  private static int orientation(MultipartFile file) throws IOException {
    try (var in = new BufferedInputStream(file.getInputStream())) {
      var metadata = JpegMetadataReader.readMetadata(in, List.of(new ExifReader()));
      var directory = metadata.getFirstDirectoryOfType(ExifIFD0Directory.class);
      Integer tag =
          directory == null ? null : directory.getInteger(ExifIFD0Directory.TAG_ORIENTATION);
      return tag == null ? 1 : tag;
    } catch (JpegProcessingException e) {
      // Optional metadata can be missing or damaged even in a decodable JPEG.
      return 1;
    }
  }

  static BufferedImage orient(BufferedImage source, int direction) {
    int w = source.getWidth(), h = source.getHeight();
    AffineTransform transform =
        switch (direction) {
          case 2 -> new AffineTransform(-1, 0, 0, 1, w, 0);
          case 3 -> new AffineTransform(-1, 0, 0, -1, w, h);
          case 4 -> new AffineTransform(1, 0, 0, -1, 0, h);
          case 5 -> new AffineTransform(0, 1, 1, 0, 0, 0);
          case 6 -> new AffineTransform(0, 1, -1, 0, h, 0);
          case 7 -> new AffineTransform(0, -1, -1, 0, h, w);
          case 8 -> new AffineTransform(0, -1, 1, 0, 0, w);
          default -> new AffineTransform();
        };
    if (transform.isIdentity() && source.getColorModel().getNumColorComponents() != 4)
      return source;
    boolean swap = direction >= 5 && direction <= 8;
    BufferedImage target =
        new BufferedImage(swap ? h : w, swap ? w : h, BufferedImage.TYPE_3BYTE_BGR);
    var graphics = target.createGraphics();
    try {
      graphics.drawImage(source, transform, null);
    } finally {
      graphics.dispose();
    }
    return target;
  }

  private String save(long id, Photo photo, Map<String, Object> actor) throws IOException {
    String key = UUID.randomUUID().toString();
    Files.createDirectories(directory);
    Path target = directory.resolve(key + (photo.jpeg() ? ".jpg" : ".png"));
    boolean saved = false;
    try {
      if (photo.jpeg()) writeJpeg(photo.picture(), target);
      else if (!ImageIO.write(photo.picture(), "png", target.toFile()))
        throw fail(BAD_REQUEST, "无法保存该照片，请更换图片");
      orders.attachment(id, actor, key, photo.jpeg() ? "image/jpeg" : "image/png");
      saved = true;
      return key;
    } finally {
      if (!saved) Files.deleteIfExists(target);
    }
  }

  private static void writeJpeg(BufferedImage picture, Path target) throws IOException {
    var writer = ImageIO.getImageWritersByFormatName("jpeg").next();
    try (var output = new FileImageOutputStream(target.toFile())) {
      writer.setOutput(output);
      var params = writer.getDefaultWriteParam();
      params.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
      params.setCompressionQuality(0.86f);
      // Orientation is already reflected in the pixels. Do not preserve GPS or other EXIF data.
      writer.write(null, new IIOImage(picture, null, null), params);
    } finally {
      writer.dispose();
    }
  }
}
