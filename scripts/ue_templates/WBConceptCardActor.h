// 关卡白盒 · 概念图 3D UI 立牌（2026-12-22）
// 挂在关卡里的白盒「概念图」：只有图片本身、不受灯光影响、被墙正常遮挡；
// 试玩 / 运行时只绕竖轴（Yaw）转向玩家，始终竖直；没有碰撞，不挡路。
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "WBConceptCardActor.generated.h"

class UMaterialInstanceDynamic;
class UMaterialInterface;
class USceneComponent;
class UStaticMeshComponent;
class UTexture2D;

UCLASS()
class AWBConceptCardActor : public AActor
{
	GENERATED_BODY()

public:
	AWBConceptCardActor();

	/** 卡片纹理（白色盒子的概念图） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Whitebox|ConceptCard")
	TObjectPtr<UTexture2D> CardTexture;

	/** 父材质：要求 TextTex 纹理参数 + 输出到 Emissive / Opacity（默认用 LabelText_M） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Whitebox|ConceptCard")
	TObjectPtr<UMaterialInterface> CardMaterial;

	/** 卡片宽 / 高（cm）；高度由调用方按原图比例算好 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Whitebox|ConceptCard")
	float WidthCm = 200.0f;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Whitebox|ConceptCard")
	float HeightCm = 112.5f;

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Whitebox|ConceptCard")
	TObjectPtr<UStaticMeshComponent> CardPlane;

	/** 根（不旋转）；CardPlane 挂在它下面，自己的相对旋转负责把平面竖起来 */
	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Whitebox|ConceptCard")
	TObjectPtr<USceneComponent> SceneRoot;

	/** 生成器在属性写完后调用：重建材质实例、按宽高设平面缩放 */
	UFUNCTION(BlueprintCallable, Category = "Whitebox|ConceptCard")
	void RefreshCard();

	/** 只绕竖轴转向玩家镜头（水平方向，Pitch / Roll 恒为 0） */
	UFUNCTION(BlueprintCallable, Category = "Whitebox|ConceptCard")
	void FacePlayer();

	virtual void OnConstruction(const FTransform& Transform) override;
	virtual void BeginPlay() override;
	virtual void Tick(float DeltaSeconds) override;

private:
	/** 运行期动态材质（不落盘：材质实例存盘会丢；就绪后由纹理 + 父材质重建） */
	UPROPERTY(Transient)
	TObjectPtr<UMaterialInstanceDynamic> CardMID;
};
