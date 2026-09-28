import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { minioClient } from '../index';

export class StorageService {
    private static bucketName = process.env.MINIO_BUCKET || 'greencoins';
    private static localUploadsDir = path.join(process.cwd(), 'uploads', 'observations');

    /**
     * Check if current runtime requires production-grade cloud object storage.
     */
    static isProduction(): boolean {
        return (
            process.env.NODE_ENV === 'production' ||
            process.env.STORAGE_DRIVER === 'minio' ||
            process.env.REQUIRE_OBJECT_STORAGE === 'true'
        );
    }

    /**
     * Store observation image using MinIO object storage.
     * In production (NODE_ENV=production or REQUIRE_OBJECT_STORAGE=true),
     * local filesystem fallback is strictly PROHIBITED; failures throw clear errors.
     * In development/testing, local fallback is permitted with warning logs.
     *
     * Guaranteed never to expose private MinIO access keys or internal storage secrets.
     */
    static async storeObservationImage(
        buffer: Buffer,
        originalFilename: string,
        mimeType: string,
        plantId: number
    ): Promise<string> {
        const sanitized = (originalFilename || 'obs.jpg').replace(/[^a-zA-Z0-9._-]/g, '_');
        const objectName = `observations/obs-${plantId}-${uuidv4()}-${sanitized}`;
        const bucket = this.bucketName;
        const inProduction = this.isProduction();

        // 1. Try MinIO / S3 object storage
        try {
            await minioClient.putObject(bucket, objectName, buffer, buffer.length, {
                'Content-Type': mimeType,
            });
            return `/${bucket}/${objectName}`;
        } catch (minioErr: any) {
            // In production mode, local filesystem fallback is strictly PROHIBITED
            if (inProduction) {
                console.error(
                    `[StorageService] CRITICAL: Production object storage failure for bucket '${bucket}', object '${objectName}'. ` +
                    `Local filesystem fallback is strictly PROHIBITED in production mode. Error: ${minioErr.message}`
                );
                throw new Error(
                    `Production storage error: Cloud object storage (MinIO/S3) is required in production mode. ` +
                    `Failed to upload object '${objectName}' to bucket '${bucket}': ${minioErr.message}`
                );
            }

            // In development / testing mode, explicit fallback is permitted with warning
            console.warn(
                `[StorageService] Development Notice: MinIO object storage unavailable (${minioErr.message}). ` +
                `Using development local filesystem fallback.`
            );

            try {
                if (!fs.existsSync(this.localUploadsDir)) {
                    fs.mkdirSync(this.localUploadsDir, { recursive: true });
                }
                const filenameOnly = path.basename(objectName);
                const localFilePath = path.join(this.localUploadsDir, filenameOnly);
                await fs.promises.writeFile(localFilePath, buffer);
                return `/uploads/observations/${filenameOnly}`;
            } catch (fsErr: any) {
                console.error('[StorageService] Local storage write failed:', fsErr.message);
                throw new Error(`Failed to persist observation image: ${fsErr.message}`);
            }
        }
    }

    /**
     * Retrieve an object stream for an image.
     * Supports both MinIO objects (e.g. /greencoins/observations/...) and local fallback files.
     */
    static async getObjectStream(
        imagePath: string
    ): Promise<{ stream: NodeJS.ReadableStream; contentType: string; size?: number }> {
        const cleanPath = imagePath.startsWith('/') ? imagePath.substring(1) : imagePath;

        // Check if it's a MinIO bucket path (e.g. greencoins/observations/...)
        if (cleanPath.startsWith(this.bucketName + '/')) {
            const objectName = cleanPath.substring(this.bucketName.length + 1);
            try {
                const stat = await minioClient.statObject(this.bucketName, objectName);
                const stream = await minioClient.getObject(this.bucketName, objectName);
                return {
                    stream,
                    contentType: stat.metaData?.['content-type'] || 'image/png',
                    size: stat.size,
                };
            } catch (minioErr: any) {
                console.error(`[StorageService] Failed to retrieve object '${objectName}' from MinIO:`, minioErr.message);
                throw new Error(`Object not found in object storage: ${minioErr.message}`);
            }
        }

        // Local filesystem path
        const localFilename = path.basename(cleanPath);
        const localFilePath = path.join(this.localUploadsDir, localFilename);
        if (!fs.existsSync(localFilePath)) {
            throw new Error(`File not found on local storage: ${localFilename}`);
        }
        const stat = await fs.promises.stat(localFilePath);
        const stream = fs.createReadStream(localFilePath);
        const ext = path.extname(localFilename).toLowerCase();
        const contentType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
        return { stream, contentType, size: stat.size };
    }

    /**
     * Generate secure, time-limited presigned URL for private object access.
     */
    static async getPresignedUrl(objectName: string, expirySeconds = 3600): Promise<string> {
        const cleanName = objectName.startsWith('/') ? objectName.substring(1) : objectName;
        const nameWithoutBucket = cleanName.startsWith(this.bucketName + '/')
            ? cleanName.substring(this.bucketName.length + 1)
            : cleanName;
        return await minioClient.presignedGetObject(this.bucketName, nameWithoutBucket, expirySeconds);
    }

    /**
     * Check if MinIO object storage is healthy and available.
     */
    static async isObjectStorageAvailable(): Promise<boolean> {
        try {
            return await minioClient.bucketExists(this.bucketName);
        } catch {
            return false;
        }
    }

    /**
     * Inspect verified storage configuration (secrets redacted).
     */
    static verifyConfiguration(): {
        bucket: string;
        endpoint: string;
        port: number;
        isProduction: boolean;
        useSSL: boolean;
    } {
        return {
            bucket: this.bucketName,
            endpoint: process.env.MINIO_ENDPOINT || 'localhost',
            port: parseInt(process.env.MINIO_PORT || '9000'),
            isProduction: this.isProduction(),
            useSSL: process.env.MINIO_USE_SSL === 'true',
        };
    }
}
